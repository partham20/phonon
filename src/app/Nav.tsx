export default function Nav() {
  return (
    <nav>
      <a className="brand" href="/">Phonon</a>
      <a href="/record">Record</a>
      <a href="/search">Search</a>
      <form action="/api/logout" method="post" style={{ margin: 0 }}>
        <button className="secondary" type="submit">Log out</button>
      </form>
    </nav>
  );
}
