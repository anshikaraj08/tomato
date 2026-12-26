export function ErrorNote({ error }) {
  if (!error) return null;
  return (
    <div className="note error" role="alert">
      {error.message}
      {error.details?.length > 0 && (
        <ul>
          {error.details.map(({ path, message }) => (
            <li key={path + message}>
              {path.split('.').slice(1).join(' ')}: {message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
