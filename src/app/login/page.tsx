export default async function Login({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams;
  return (
    <main>
      <h1>Phonon</h1>
      <form className="card" action="/api/login" method="post">
        <div className="row">
          <input type="password" name="password" placeholder="Password" autoFocus required autoComplete="current-password" />
          <button type="submit">Sign in</button>
        </div>
        {e && <p className="err">Wrong password, or too many tries. Wait a minute.</p>}
      </form>
    </main>
  );
}
