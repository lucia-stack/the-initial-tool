'use client';
import { useFormState } from 'react-dom';
import { login } from '@/lib/actions';

export default function LoginPage() {
  const [state, action] = useFormState(login, null as null | { error?: string });
  return (
    <div className="login panel">
      <h1>The Initial</h1>
      <p className="sub">Sign in to the testing platform.</p>
      <form action={action}>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoFocus required />
        </div>
        {state?.error && <div className="flag error">{state.error}</div>}
        <button className="btn" style={{ width: '100%', justifyContent: 'center' }}>Sign in</button>
      </form>
    </div>
  );
}
