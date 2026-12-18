export function ProfileForm({ onSave }) {
  return <form onSubmit={(event) => { event.preventDefault(); onSave(event.target.name.value); }}>
    <div className="label">Full name</div>
    <input name="name" placeholder="Your name" />
    <div className="hint">This is required</div>
    <button><span>Save</span></button>
  </form>;
}
