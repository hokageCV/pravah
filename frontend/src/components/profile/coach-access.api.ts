import { BASE_URL } from '../../constants';
import { useAuthStore } from '../auth/auth.store';

export type AccessStatus =
  'none' | 'pending' | 'approved' | 'rejected' | 'revoked';
export type Review = {
  userId: number;
  requestedAt: number;
  decision: 'approve' | 'reject' | 'revoke';
};

export type CoachDisclosure = {
  version: string;
  provider: string;
  purpose: string;
  sends: string[];
  excludes: string;
  processing: string;
  recovery: string;
  maxBodyBytes: number;
  maxQuestionBytes: number;
};

type Applicant = Pick<Review, 'userId' | 'requestedAt'> & {
  username: string;
  email: string;
  emailVerified: boolean | null;
};

async function agentRequest<T>(
  path: string,
  signal?: AbortSignal,
  body?: object,
): Promise<T> {
  const token = useAuthStore.getState().token;
  if (!token) throw new Error('Sign in to manage coach access.');
  const response = await fetch(`${BASE_URL}/agent/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
  if (!response.ok) throw new Error('Could not update coach access.');
  return response.json();
}

export const coachAccess = {
  status: (signal: AbortSignal) =>
    agentRequest<{
      status: AccessStatus;
      isAdmin: boolean;
      available: boolean;
    }>('access', signal),
  disclosure: (signal: AbortSignal) =>
    agentRequest<CoachDisclosure>('disclosure', signal),
  request: (disclosureVersion: string) =>
    agentRequest('access', undefined, { disclosureVersion }),
  list: (status: 'pending' | 'approved', after: number, signal: AbortSignal) =>
    agentRequest<{ requests: Applicant[]; nextAfter: number | null }>(
      `access/requests?status=${status}&after=${after}`,
      signal,
    ),
  review: (review: Review) => agentRequest('access/review', undefined, review),
};
