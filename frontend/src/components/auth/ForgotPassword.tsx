import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { BASE_URL } from '../../constants';

export function ForgotPassword() {
  let [email, setEmail] = useState('');
  let [success, setSuccess] = useState(false);

  let mutation = useMutation({
    mutationFn: async (email: string) => {
      let res = await fetch(`${BASE_URL}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });

      if (!res.ok) throw new Error('Failed to send reset email');

      return res.json();
    },
    onSuccess: () => {
      setSuccess(true);
    },
  });

  let handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    mutation.mutate(email);
  };

  if (success) {
    return (
      <div className='min-h-screen bg-c-background flex items-center justify-center px-4'>
        <div className='bg-c-surface border border-border rounded-2xl shadow-md p-8 w-full max-w-md text-center'>
          <div className='text-green-600 text-5xl mb-4'>✓</div>
          <h2 className='text-xl font-semibold text-c-text mb-2'>
            Check Your Email
          </h2>
          <p className='text-c-text mb-6'>
            If an account exists, we have sent a password reset link.
          </p>
          <Link
            to='/auth/login'
            className='text-c-accent hover:underline font-medium'
          >
            Back to Login
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className='min-h-screen bg-c-background flex items-center justify-center px-4'>
      <div className='bg-c-surface border border-border rounded-2xl shadow-md p-8 w-full max-w-md'>
        <h2 className='text-xl font-semibold text-c-text mb-2'>
          Forgot Password
        </h2>
        <p className='text-sm text-c-text mb-6'>
          Enter your email and we'll send you a link to reset your password.
        </p>

        {mutation.isError && (
          <p className='text-red-600 mb-4'>
            Failed to send reset email. Please try again.
          </p>
        )}

        <form onSubmit={handleSubmit} className='flex flex-col gap-4 mt-2'>
          <div>
            <label
              htmlFor='email'
              className='block text-sm font-medium text-c-text mb-1'
            >
              Email
            </label>
            <input
              type='email'
              id='email'
              name='email'
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className='w-full px-3 py-2 border border-c-border rounded-lg bg-c-surface text-sm text-c-text focus:outline-none focus:ring-2 focus:ring-c-accent/40 focus:border-c-accent'
            />
          </div>
          <button
            type='submit'
            disabled={mutation.isPending}
            className='btn border-none mt-2 self-end bg-c-accent hover:bg-c-accent-hover text-white font-semibold px-4 py-2 rounded-lg transition duration-200 disabled:opacity-50'
          >
            {mutation.isPending ? 'Sending...' : 'Send Reset Link'}
          </button>
        </form>

        <p className='mt-6 text-sm text-c-text'>
          Remember your password?{' '}
          <Link
            to='/auth/login'
            className='text-c-accent hover:underline font-medium'
          >
            Log in
          </Link>
        </p>
      </div>
    </div>
  );
}
