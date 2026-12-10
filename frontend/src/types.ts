export type User = {
  id: number;
  username: string;
  email: string;
  createdAt: string | null;
  updatedAt: string | null;
};

export type Habit = {
  id: number;
  userId: number;
  name: string;
  isActive: boolean | null;
  description: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type GoalLevel = 'A' | 'B' | 'C';

export type Goal = {
  id: number;
  habitId: number;
  level: GoalLevel;
  targetValue: number;
  unit: string;
  description: string;
  createdAt: string | null;
  updatedAt: string | null;
};

export type Log = {
  id: number;
  habitId: number;
  date: string;
  goalLevel: GoalLevel;
  createdAt: string | null;
  updatedAt: string | null;
};

export type StreakInfo = {
  currentStreak: number;
  longestStreak: number;
};

export type LogResponse = {
  logs: Log[];
  streakInfo: StreakInfo;
};

export type Group = {
  id: number;
  name: string;
  ownerId: number;
  createdAt: string | null;
  updatedAt?: string | null;
};

export type Membership = {
  id: number;
  groupId: number;
  userId: number;
  createdAt: string | null;
  updatedAt: string | null;
};

export type MemberHabit = {
  userId: number;
  userName: string;
  habitId: number;
  habitName: string;
  habitCreatedAt: string | null;
};

export type DayData = {
  day: string;
  date: string;
  weekday: number; // 0 (Sun) to 6 (Sat)
};

export type MonthData = {
  name: string;
  days: (DayData | null)[];
};

export type Grade = {
  userId: number;
  username: string;
  grade: number;
};
