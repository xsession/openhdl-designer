type Props = {
  source: string;
  setSource: (source: string) => void;
  generate: () => void;
};

export function CodeEditor({ source, setSource, generate }: Props) {
  return (
    <div className="code">
      <div className="code-toolbar">
        <button onClick={generate}>Regenerate</button>
        <button onClick={() => navigator.clipboard.writeText(source)}>Copy</button>
      </div>
      <textarea
        spellCheck={false}
        value={source}
        onChange={(event) => setSource(event.target.value)}
      />
    </div>
  );
}
