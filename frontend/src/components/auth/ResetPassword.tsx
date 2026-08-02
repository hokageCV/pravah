import { useMutation } from '@tanstack/react-query';
import { Link, useRouter, useSearch } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { BASE_URL } from '../../constants';
import { PasswordInput } from './password';

export function ResetPassword() {
  let { token } = useSearch({ from: '/auth/reset-password' });

  let [password, setPassword] = useState('');
  let [confirmPassword, setConfirmPassword] = useState('');
  let [error, setError] = useState('');

  let router = useRouter();

  let mutation = useMutation({
    mutationFn: async ({
      token,
      password,
    }: {
      token: string;
      password: string;
    }) => {
      let res = await fetch(`${BASE_URL}/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });

      if (!res.ok) {
        let data = await res.json();
        throw new Error(data.error || 'Failed to reset password');
      }

      return res.json();
    },
    onSuccess: () => {
      router.navigate({ to: '/auth/login', search: { resetSuccess: true } });
    },
  });

  let handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters');
      return;
    }

    if (!token) {
      setError('Invalid reset token');
      return;
    }

    mutation.mutate({ token, password });
  };

  if (!token) {
    return (
      <div className='min-h-screen bg-c-background flex items-center justify-center px-4'>
        <div className='bg-c-surface border border-border rounded-2xl shadow-md p-8 w-full max-w-md text-center'>
          <h2 className='text-xl font-semibold text-c-text mb-2'>
            Invalid Link
          </h2>
          <p className='text-c-text mb-6'>
            This password reset link is invalid or has expired.
          </p>
          <Link
            to='/auth/forgot-password'
            className='text-c-accent hover:underline font-medium'
          >
            Request a new reset link
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className='min-h-screen bg-c-background flex items-center justify-center px-4'>
      <div className='bg-c-surface border border-border rounded-2xl shadow-md p-8 w-full max-w-md'>
        <h2 className='text-xl font-semibold text-c-text mb-4'>
          Reset Password
        </h2>

        {error && <p className='text-red-600 mb-4'>{error}</p>}
        {mutation.isError && (
          <p className='text-red-600 mb-4'>
            {mutation.error instanceof Error
              ? mutation.error.message
              : 'Failed to reset password'}
          </p>
        )}

        <form onSubmit={handleSubmit} className='flex flex-col gap-4 mt-2'>
          <PasswordInput
            id='password'
            name='password'
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />

          <PasswordInput
            id='confirmPassword'
            name='confirmPassword'
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            label='Confirm Password'
            required
          />

          <button
            type='submit'
            disabled={mutation.isPending}
            className='btn border-none mt-2 self-end bg-c-accent hover:bg-c-accent-hover text-white font-semibold px-4 py-2 rounded-lg transition duration-200 disabled:opacity-50'
          >
            {mutation.isPending ? 'Resetting...' : 'Reset Password'}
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
