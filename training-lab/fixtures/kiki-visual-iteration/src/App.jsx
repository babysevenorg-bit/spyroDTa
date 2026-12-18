import { useState } from "react";

export function App() {
  const [email, setEmail] = useState("");
  const [joined, setJoined] = useState(false);

  function submit(event) {
    event.preventDefault();
    if (email.trim()) setJoined(true);
  }

  return <main className="page-shell">
    <nav className="topbar"><a className="wordmark" href="#top"><span className="mark">f</span> fieldnotes</a><a className="nav-link" href="#issue">The latest issue <span aria-hidden="true">↗</span></a></nav>
    <section className="hero" id="top"><div className="hero-copy"><p className="eyebrow"><span /> A SMALLER, SLOWER INTERNET</p><h1>A field guide<br />for <em>curious</em> minds.</h1><p className="intro">One thoughtful dispatch each week. Notes on places, ideas, and the details that make a day feel a little bigger.</p>
      {joined ? <p className="success" role="status">You’re on the list. Look out for a note from us soon.</p> : <form className="signup" onSubmit={submit}><label htmlFor="email">Your email address</label><div className="signup-row"><input id="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" /><button type="submit">Join the fieldnotes <span aria-hidden="true">→</span></button></div><small>Free, unhurried, and easy to leave whenever you like.</small></form>}
    </div><div className="hero-art" role="img" aria-label="Illustrated quiet hillside at sunset"><div className="sun" /><div className="ridge ridge-back" /><div className="ridge ridge-front" /><span className="art-note">FIELD NOTE Nº 028<br />SOMEWHERE QUIET</span></div></section>
    <section className="issue" id="issue"><div><p className="eyebrow">THIS WEEK’S FIELDNOTE</p><h2>The useful art<br />of looking closer.</h2></div><p>We visit a tiny bookshop that keeps no bestseller list, and ask what changes when we give ordinary things our full attention.</p><a href="#top" aria-label="Back to the signup form">Read the note <span aria-hidden="true">↗</span></a></section>
    <footer><span>Fieldnotes · A little room for wonder</span><span>Made for the in-between moments</span></footer>
  </main>;
}
