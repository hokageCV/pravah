import type { SQL } from 'drizzle-orm';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { createDb } from '@/db';
import type { EnvType } from '@/env';
import { reserveModelCall } from './agent.admission';
import {
  type ActiveAnalysisRun,
  type AnalysisRunOutcome,
  analysisBinding,
  analysisResult,
  openAnalysisRun,
} from './agent.analysis-run';
import {
  type AgentConfig,
  agentConfig,
  canUseAgent,
  estimatedCost,
} from './agent.config';
import { buildHabitContext } from './agent.context';
import { runDeadline } from './agent.deadline';
import { agentFingerprint } from './agent.fingerprint';
import { runAgentLoop } from './agent.loop';
import { type AgentModel, createAgentModel } from './agent.model';
import {
  buildModelContext,
  type ModelContext,
  promptVersion,
} from './agent.model-context';
import { groundObservation, renderAnalysis } from './agent.observations';
import { type AgentRunResult, createAgentRunStore } from './agent.run-store';
import { type AgentStep, safeUsage } from './agent.steps';
import { dispatchAgentTool } from './agent.tools';

type AnalysisUser = { id: number; coachAccess: string };

export type HabitAnalysisInput = {
  habitId: number;
  question: string;
  consent: true;
  disclosureVersion: string;
};

export function habitAnalysisConfig(env: EnvType, user: AnalysisUser) {
  return canUseAgent(env, user) ? agentConfig(env) : null;
}

export type AgentTrace = {
  requestId: string;
  steps: AgentStep[];
  model: string | null;
  promptVersion: string;
  contextBudget: ModelContext['budget'] | null;
  finalContextBudget: ModelContext['budget'] | null;
  latencyMs: number;
  inputTokens: number | null;
  inputTokenDelta: number | null;
  outputTokens: number | null;
  estimatedCostMicroUsd: number | null;
  reservedMicroUsd: number | null;
  outcome: string;
};

export function createAgentTrace(config: AgentConfig | null): AgentTrace {
  return {
    requestId: crypto.randomUUID(),
    steps: [],
    model: config?.AGENT_MODEL ?? null,
    promptVersion,
    contextBudget: null,
    finalContextBudget: null,
    latencyMs: 0,
    inputTokens: null,
    inputTokenDelta: null,
    outputTokens: null,
    estimatedCostMicroUsd: null,
    reservedMicroUsd: null,
    outcome: 'unavailable',
  };
}

function recordUsage(
  trace: AgentTrace,
  config: AgentConfig,
  budget: ModelContext['budget'],
  reservation: number,
  result: Awaited<ReturnType<AgentModel>>,
) {
  const { inputTokens: input, outputTokens: output } = safeUsage(result.usage);
  // Never report a partial token count as the whole run's usage.
  const first = trace.reservedMicroUsd === null;
  function total(previous: number | null, current: number | null) {
    if (first || current === null) return current;
    return previous === null ? null : previous + current;
  }
  trace.inputTokens = total(trace.inputTokens, input);
  trace.outputTokens = total(trace.outputTokens, output);
  trace.inputTokenDelta = total(
    trace.inputTokenDelta,
    input === null ? null : input - budget.inputUpperBound,
  );
  trace.reservedMicroUsd = (trace.reservedMicroUsd ?? 0) + reservation;
  // A failed call or incomplete usage retains at least its full reservation.
  const cost =
    (result.status === 'output' ||
      result.status === 'tool_call' ||
      result.status === 'tool_calls') &&
    input !== null &&
    output !== null
      ? estimatedCost(config, input, output)
      : estimatedCost(
          config,
          Math.max(budget.inputReserve, input ?? 0),
          Math.max(config.AGENT_MAX_OUTPUT_TOKENS, output ?? 0),
        );
  trace.estimatedCostMicroUsd = (trace.estimatedCostMicroUsd ?? 0) + cost;
}

export function createHabitAnalysis({
  now = () => new Date(),
  model = createAgentModel(),
}: {
  now?: () => Date;
  model?: AgentModel;
} = {}) {
  // The caller authenticates the user and validates channel-specific consent.
  return async ({
    env,
    user,
    input,
    requestKey,
    signal,
    onRun,
    trace,
    authorizeModel,
    createGuard,
  }: {
    env: EnvType;
    user: AnalysisUser;
    input: HabitAnalysisInput;
    requestKey?: string;
    signal: AbortSignal;
    onRun?: (id: string) => void;
    trace?: AgentTrace;
    authorizeModel?: () => Promise<boolean>;
    createGuard?: SQL;
  }): Promise<AnalysisRunOutcome> => {
    const userId = user.id;
    const canUse = () => canUseAgent(env, user);
    const config = habitAnalysisConfig(env, user);
    const telemetry = trace ?? createAgentTrace(config);
    let db: ReturnType<typeof createDb> | undefined;
    let analysisDeadline: ReturnType<typeof runDeadline> | undefined;
    try {
      if (!config) {
        telemetry.outcome = 'disabled';
        return analysisResult(HttpStatusCodes.SERVICE_UNAVAILABLE, {
          error: 'Habit analysis is unavailable',
        });
      }

      const { habitId, question, consent, disclosureVersion } = input;
      const deadline = runDeadline(signal, config.AGENT_TIMEOUT_MS);
      analysisDeadline = deadline;
      const database = createDb(env);
      db = database;
      const asOf = now();
      const context = await deadline.wait(() =>
        buildHabitContext(database, userId, habitId, asOf),
      );
      telemetry.outcome = context.status;
      if (context.status === 'not_found')
        return analysisResult(HttpStatusCodes.NOT_FOUND, {
          error: 'Habit not found',
        });
      if (context.status !== 'ready') {
        return analysisResult(
          requestKey === undefined
            ? HttpStatusCodes.OK
            : HttpStatusCodes.CONFLICT,
          { source: 'unavailable', reason: context.status },
        );
      }

      const { facts } = context;
      let active: ActiveAnalysisRun | undefined;
      if (requestKey !== undefined) {
        const [inputFingerprint, binding] = await deadline.wait(() =>
          Promise.all([
            agentFingerprint(
              JSON.stringify([habitId, question, consent, disclosureVersion]),
            ),
            analysisBinding(facts, config),
          ]),
        );
        const opened = await openAnalysisRun({
          store: createAgentRunStore(database, userId),
          deadline,
          requestKey,
          inputFingerprint,
          binding,
          canUse,
          onRun,
          createGuard,
        });
        if (opened.kind !== 'active') {
          telemetry.outcome = `run_${opened.kind === 'pending' ? HttpStatusCodes.ACCEPTED : opened.status}`;
          return opened;
        }
        active = opened;
      }

      const callModel = async (step: ModelContext) => {
        if (deadline.expired()) return { status: 'timeout' } as const;
        if (!canUse()) return { status: 'disabled' } as const;
        let reservation: Awaited<ReturnType<typeof reserveModelCall>>;
        try {
          reservation = await deadline.wait(() =>
            reserveModelCall(database, config, userId),
          );
        } catch {
          return {
            status: deadline.expired() ? 'timeout' : 'admission_unavailable',
          } as const;
        }
        if (reservation === 'disabled') return { status: 'disabled' } as const;
        if (reservation === null) return { status: 'limited' } as const;
        if (!canUse()) {
          recordUsage(telemetry, config, step.budget, reservation, {
            status: 'provider_error',
          });
          return { status: 'disabled' } as const;
        }
        let result: Awaited<ReturnType<AgentModel>>;
        try {
          if (authorizeModel && !(await deadline.wait(authorizeModel))) {
            recordUsage(telemetry, config, step.budget, reservation, {
              status: 'provider_error',
            });
            return { status: 'disabled' } as const;
          }
          result = await deadline.wait(() =>
            model(config, step.content, deadline.signal),
          );
        } catch {
          result = {
            status: deadline.expired() ? 'timeout' : 'provider_error',
          };
        }
        recordUsage(telemetry, config, step.budget, reservation, result);
        return result;
      };

      const fallback = (
        reason: string,
        status: number = HttpStatusCodes.OK,
      ): AgentRunResult => {
        telemetry.outcome = reason;
        return { status, body: { source: 'facts', ...renderAnalysis(facts) } };
      };

      const analyze = async (): Promise<AgentRunResult> => {
        const modelContext = await deadline.wait(() =>
          buildModelContext(config, question, facts, {}, 'initial'),
        );
        telemetry.contextBudget = modelContext.budget;
        if (modelContext.status === 'overflow') {
          telemetry.outcome = 'context_overflow';
          return {
            status: HttpStatusCodes.REQUEST_TOO_LONG,
            body: { error: 'Model context is too large' },
          };
        }
        const result = await runAgentLoop({
          initial: modelContext,
          steps: telemetry.steps,
          facts,
          deadline,
          callModel,
          readTool: (call) =>
            dispatchAgentTool(
              database,
              { userId, habitId, now: asOf },
              call.name,
              call.input,
            ),
          buildStep: async (history, finalize) => {
            const step = await buildModelContext(
              config,
              question,
              facts,
              {},
              {
                history,
                finalize,
              },
            );
            if (finalize && !deadline.expired())
              telemetry.finalContextBudget = step.budget;
            return step;
          },
          persistence: active?.persistence,
        });
        if (
          result.status === 'limited' ||
          result.status === 'admission_unavailable'
        ) {
          return fallback(
            result.status,
            result.status === 'limited'
              ? HttpStatusCodes.TOO_MANY_REQUESTS
              : HttpStatusCodes.SERVICE_UNAVAILABLE,
          );
        }
        if (result.status === 'output') {
          const grounded = groundObservation(facts, result.output);
          if (grounded) {
            telemetry.outcome = 'model';
            return {
              status: HttpStatusCodes.OK,
              body: {
                source: 'model',
                ...renderAnalysis(facts, grounded.clarification),
              },
            };
          }
          return fallback('ungrounded_output');
        }
        if (active && result.status === 'habit_changed') {
          telemetry.outcome = result.status;
          return {
            status: HttpStatusCodes.CONFLICT,
            body: { error: 'Habit analysis context changed; use a new key' },
          };
        }
        if (active && result.status === 'model_limit') {
          telemetry.outcome = result.status;
          return {
            status: HttpStatusCodes.SERVICE_UNAVAILABLE,
            body: { error: 'Habit analysis could not resume' },
          };
        }
        return fallback(result.status);
      };

      let response: AgentRunResult;
      try {
        response = await analyze();
      } catch (error) {
        if (active && !deadline.expired()) throw error;
        response = fallback(deadline.expired() ? 'timeout' : 'provider_error');
      }
      if (!canUse() || telemetry.outcome === 'disabled') {
        telemetry.outcome = 'disabled';
        const unavailable = {
          status: HttpStatusCodes.SERVICE_UNAVAILABLE,
          body: { error: 'Habit analysis is unavailable' },
        };
        return active
          ? await active.finish(unavailable, telemetry.steps)
          : analysisResult(unavailable.status, unavailable.body);
      }
      if (!active) return analysisResult(response.status, response.body);
      if (deadline.expired() || telemetry.outcome === 'timeout') {
        telemetry.outcome = 'timeout';
        return await active.interrupt(
          {
            status: HttpStatusCodes.GATEWAY_TIMEOUT,
            body: { source: 'unavailable', reason: 'timeout' },
          },
          telemetry.steps,
        );
      }
      if (telemetry.outcome === 'admission_unavailable')
        return await active.interrupt(
          {
            status: HttpStatusCodes.SERVICE_UNAVAILABLE,
            body: { error: 'Habit analysis is unavailable' },
          },
          telemetry.steps,
        );
      return await active.finish(response, telemetry.steps);
    } catch {
      if (analysisDeadline?.expired()) {
        telemetry.outcome = 'timeout';
        return analysisResult(HttpStatusCodes.GATEWAY_TIMEOUT, {
          source: 'unavailable',
          reason: 'timeout',
        });
      }
      telemetry.outcome = 'unavailable';
      return analysisResult(HttpStatusCodes.SERVICE_UNAVAILABLE, {
        error: 'Habit analysis is unavailable',
      });
    } finally {
      db?.$client.close();
    }
  };
}
