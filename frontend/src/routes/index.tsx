import { createFileRoute, redirect } from '@tanstack/react-router';
import { HabitList } from '../components/habits/habit-list';
import { isAuthenticated } from '../utils/auth';

export const Route = createFileRoute('/')({
  beforeLoad: () => {
    if (!isAuthenticated()) throw redirect({ to: '/info' });
  },
  component: HomeComponent,
});

function HomeComponent() {
  return (
    <main
      aria-label='Habits'
      className='mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10'
    >
      <HabitList />
    </main>
  );
}
