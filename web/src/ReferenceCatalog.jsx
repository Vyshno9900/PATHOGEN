import { useEffect, useState } from 'react';

export function ReferenceCatalog() {
  const [input, setInput] = useState('Bacillus subtilis');
  const [mode, setMode] = useState('name');
  const [search, setSearch] = useState({ query: input, mode, page: 1 });
  const [view, setView] = useState({ loading: true });
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setView({ loading: true });
      try {
        const base = (import.meta.env.VITE_PYTHON_API_URL || '').replace(/\/$/, '');
        const params = new URLSearchParams(search);
        const response = await fetch(base + '/v1/workflows/reference-catalog?' + params, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        setView({ data });
      } catch {
        if (!controller.signal.aborted) setView({ error: true });
      }
    }
    load();
    return () => controller.abort();
  }, [search]);
  const { data } = view;
  return <section className="desk-register">
    <header className="desk-toolbar"><h2>Nucleotide catalog</h2>
      <form onSubmit={event => { event.preventDefault(); setSearch({ query: input.trim(), mode, page: 1 }); }}>
        <label>Search by
          <select value={mode} onChange={event => { setMode(event.target.value); setInput(''); }}>
            <option value="name">Organism name</option><option value="id">Accession or record ID</option><option value="all">All fields</option>
          </select>
        </label>
        <input aria-label="Search term" required minLength={mode === 'id' ? 1 : 2} maxLength={150}
          pattern={mode === 'id' ? '[A-Za-z0-9_]+(\\.[0-9]+)?' : undefined}
          value={input} onChange={event => setInput(event.target.value)}
          placeholder={mode === 'name' ? 'Bacillus subtilis' : mode === 'id' ? 'ON394478.1 or numeric UID' : 'Organism, accession or gene'} />
        <button className="button button-primary" disabled={!input.trim()}>Search</button>
      </form>
    </header>
    {view.loading && <p className="desk-empty" role="status">Searching NCBI Nucleotide…</p>}
    {view.error && <p className="desk-empty" role="status">Catalog temporarily unavailable. <button className="text-button" onClick={() => setSearch({ ...search })}>Retry</button></p>}
    {data && <>
      <div className="desk-toolbar"><span>{data.total.toLocaleString()} records matching “{search.query}”</span><span>Page {search.page}</span></div>
      {data.records.length > 0 && <div className="table-scroll"><table><thead><tr><th>Accession</th><th>Record description</th><th>Length</th></tr></thead><tbody>
        {data.records.map(row => <tr key={row.uid}><td><a href={'https://www.ncbi.nlm.nih.gov/nuccore/' + row.uid} target="_blank" rel="noreferrer">{row.accession}</a><small>UID {row.uid}</small></td><td>{row.title}</td><td>{Number(row.length).toLocaleString()} bp</td></tr>)}
      </tbody></table></div>}
      <footer className="desk-toolbar"><button className="button button-secondary" disabled={search.page === 1} onClick={() => setSearch({ ...search, page: search.page - 1 })}>Previous</button>
        <button className="button button-secondary" disabled={search.page >= 500 || search.page * data.pageSize >= data.total} onClick={() => setSearch({ ...search, page: search.page + 1 })}>Next</button></footer>
    </>}
  </section>;
}
