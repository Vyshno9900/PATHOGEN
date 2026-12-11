import { ReferenceCatalog } from './ReferenceCatalog.jsx';
import { useEffect, useMemo, useState } from 'react';
import { analyzeFasta, analyzeSequence, classifyAgainstReferences, parseReferenceFasta } from '@pathogen/core';
import { getWebSupabase } from '@pathogen/backend/web';
import { deleteAnalysisRecord, deleteReferenceDataset, downloadReferenceDataset, listAnalysisRecords, listReferenceDatasets, mapCloudAnalysis, mergeCloudHistory, saveAnalysisRecord, saveReferenceDataset, subscribeToUserChanges, syncLocalAnalyses, syncReferenceCatalog } from '@pathogen/backend/repositories';
import { loadArchiveLibrary, lookupOrganism, runPythonAnalysis } from '@pathogen/backend/workflows';
import { downloadCsv, downloadJson, downloadPdf, downloadXlsx } from './reports.js';

const nav = [
  { id: 'overview', label: 'Overview', icon: '◫' },
  { id: 'analyze', label: 'New analysis', icon: '⌁' },
  { id: 'history', label: 'Analysis history', icon: '◷' },
  { id: 'references', label: 'References', icon: '◎' },
];
const storageKey = 'pathogen-atlas-analyses-v1';
const referencesKey = 'pathogen-atlas-local-references-v1';
const readHistory = () => { try { return JSON.parse(localStorage.getItem(storageKey) || '[]'); } catch { return []; } };
const readReferences = () => { try { return JSON.parse(localStorage.getItem(referencesKey) || 'null'); } catch { return null; } };

function Brand({ compact = false }) { return <div className="brand"><div className="brand-mark" aria-hidden="true"><svg viewBox="0 0 40 40" role="img"><path d="M12 7C31 13 9 27 28 33M28 7C9 13 31 27 12 33"/><path className="brand-rung" d="m15 9 10 0m-7 5 4 0m-9 6h14m-9 6h4m-7 5h10"/><circle cx="12" cy="7" r="2"/><circle cx="28" cy="33" r="2"/></svg></div>{!compact && <div className="brand-name"><strong>PATHOGEN</strong><span>ATLAS</span></div>}</div>; }
function Icon({ children }) { return <span className="nav-icon" aria-hidden="true">{children}</span>; }

function StatCard({ label, value, note, glyph }) {
  return <article className="stat-card"><div className="stat-top"><span>{label}</span><span className="stat-glyph">{glyph}</span></div><strong>{value}</strong><small>{note}</small></article>;
}

function SequenceBars({ stats }) {
  if (!stats) return null;
  const counts = stats.nucleotideCounts;
  const bases = ['A', 'C', 'G', 'T'];
  const max = Math.max(1, ...bases.map((base) => counts[base] || 0));
  return <div className="composition" aria-label="Canonical nucleotide composition bar chart">{bases.map((base) => <div className="base-row" key={base}><span>{base}</span><div className="bar-track"><div className={`base-bar base-${base.toLowerCase()}`} style={{ width: `${(counts[base] || 0) / max * 100}%` }} /></div><b>{(counts[base] || 0).toLocaleString()}</b></div>)}</div>;
}

function ResultCard({ result, onReport }) {
  const data = result?.sequence;
  if (!result) return null;
  if (!result.valid) return <section className="panel error-panel"><span className="eyebrow">VALIDATION FAILED</span><h2>Review the sequence input</h2><ul>{result.errors.map((error) => <li key={error}>{error}</li>)}</ul></section>;
  return <section className="results-wrap">
    <div className="result-title"><div><span className="eyebrow">ANALYSIS COMPLETE · {result.analysisId.slice(0, 8).toUpperCase()}</span><h2>{result.description || result.id}</h2></div><div className="report-actions"><button className="button button-secondary" onClick={onReport}>PDF ↗</button><button className="button button-secondary" onClick={() => downloadXlsx(result)}>Excel ↗</button><button className="button button-secondary" onClick={() => downloadCsv(result)}>CSV ↗</button></div></div>
    <article className="panel detail-panel" style={{minHeight: 0}}>
      <h3>Organism match</h3>
      <p role="status">{result.classification?.online?.summary || 'No online search recorded.'}</p>
      {result.classification?.online?.accession && <p>NCBI core_nt · {result.classification.online.accession} · {result.classification.online.identity}% identity · {result.classification.online.coverage}% query coverage · E-value {result.classification.online.evalue ?? "—"}</p>}
      {result.classification?.online?.logic && <p>{result.classification.online.logic}</p>}
    </article>
    <div className="stat-grid result-stats">
      <StatCard label="Sequence length" value={data.length.toLocaleString()} note="nucleotides" glyph="↔" />
      <StatCard label="GC content" value={data.gcPercent == null ? '—' : `${data.gcPercent}%`} note="of canonical bases" glyph="◒" />
      <StatCard label="Ambiguous bases" value={data.ambiguousCount.toLocaleString()} note="preserved as supplied" glyph="?" />
    </div>
    <details className="panel detail-panel"><summary>Sequence and processing details</summary><div className="detail-grid">
      <article className="panel detail-panel"><div className="panel-heading"><div><span className="eyebrow">BASE COMPOSITION</span><h3>Nucleotide counts</h3></div><span className="panel-tag">canonical</span></div><SequenceBars stats={data} /><div className="ambiguous-note"><span className="dot dot-amber" />{data.ambiguousCount.toLocaleString()} ambiguous IUPAC symbols retained</div></article>
      <article className="panel detail-panel"><div className="panel-heading"><div><span className="eyebrow">TRACEABILITY</span><h3>Processing record</h3></div><span className="panel-tag">SHA-256</span></div><div className="hash-row"><span>Input</span><code>{result.inputHash}</code></div><div className="hash-row"><span>Normalized</span><code>{result.processedSequenceHash}</code></div><div className="record-meta"><span>Processed {new Date(result.analyzedAt).toLocaleString()}</span><span>v{result.softwareVersion}</span></div></article>
    </div>
    <article className="panel sequence-panel"><div className="panel-heading"><div><span className="eyebrow">NORMALIZED SEQUENCE</span><h3>{result.id}</h3></div><span className="panel-tag">U → T · ambiguity retained</span></div><pre>{data.normalized}</pre><div className="sequence-footer"><span>Reverse complement</span><code>{data.reverseComplement}</code></div></article>

    </details>
    {result.modelInference && result.modelInference.status !== 'not_configured' && result.modelInference.reason !== 'The pinned MicrobeRT source and model bundle are not installed on the Python workflow service.' && <article className="panel model-output"><div className="panel-heading"><div><span className="eyebrow">PYTHON WORKFLOW · RAW MODEL OUTPUT</span><h3>{result.modelInference.modelName || 'MicrobeRT result'}</h3></div><span className="status-pill status-muted">{result.modelInference.status?.replaceAll('_', ' ').toUpperCase()}</span></div><p>{result.modelInference.reason || result.modelInference.scoreSemantics || 'Raw research model output; it is not calibrated confidence, experimental confirmation, or a clinical result.'}</p>{result.modelInference.output && <pre>{JSON.stringify(result.modelInference.output, null, 2).slice(0, 12000)}</pre>}</article>}
    {result.classification?.topMatches?.length > 0 && <article className="panel history-panel matches-panel"><div className="panel-heading"><div><span className="eyebrow">LOCAL REFERENCE MATCHES</span><h3>{result.referenceDataset?.name || 'Local FASTA reference set'}</h3></div><span className="panel-tag">{result.referenceDataset?.version || 'version not recorded'}</span></div><div className="table-scroll"><table><thead><tr><th>ACCESSION</th><th>ORGANISM LABEL</th><th>TAXID</th><th>IDENTITY</th><th>QUERY COVERAGE</th><th>ALIGNMENT SCORE</th></tr></thead><tbody>{result.classification.topMatches.map((match, i) => <tr key={`${match.accession}-${i}`}><td>{match.accession}</td><td>{match.organism || 'Not labeled'}</td><td>{match.taxid || '—'}</td><td>{match.alignment.identity ?? '—'}{match.alignment.identity == null ? '' : '%'}</td><td>{match.alignment.queryCoverage ?? '—'}{match.alignment.queryCoverage == null ? '' : '%'}</td><td>{match.alignment.score}</td></tr>)}</tbody></table></div><div className="record-meta"><span>Reference source: {result.referenceDataset?.sourceUrl || 'unknown'}</span><span>Database SHA-256: {result.referenceDataset?.contentSha256 || 'unknown'}</span></div></article>}
  </section>;
}

function App() {
  const [active, setActive] = useState('overview');
  const [history, setHistory] = useState(readHistory);
  const [result, setResult] = useState(null);
  const [sequence, setSequence] = useState('');
  const [mode, setMode] = useState('sequence');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [account, setAccount] = useState(null);
  const [cloudHistory, setCloudHistory] = useState([]);
  const [referenceCatalog, setReferenceCatalog] = useState(readReferences);
  const [archives, setArchives] = useState(null);
  const [archiveError, setArchiveError] = useState('');
  const [archiveAttempt, setArchiveAttempt] = useState(0);
  useEffect(() => {
    let activeRequest = true;
    let retryTimer;
    async function refreshArchives() {
      try {
        const library = await loadArchiveLibrary(import.meta.env.VITE_PYTHON_API_URL);
        if (!activeRequest) return;
        setArchives(library);
        setArchiveError('');
        if (library.partial) retryTimer = setTimeout(refreshArchives, 120000);
      } catch {
        if (!activeRequest) return;
        setArchiveError('Could not load the reference library. Retrying automatically.');
        retryTimer = setTimeout(refreshArchives, 15000);
      }
    }
    setArchiveError('');
    refreshArchives();
    return () => {
      activeRequest = false;
      clearTimeout(retryTimer);
    };
  }, [archiveAttempt]);
  const [referenceForm, setReferenceForm] = useState({ name: '', sourceUrl: '', version: '', license: '', attribution: '', downloadedAt: '' });
  const [referenceText, setReferenceText] = useState('');
  const [referenceFileName, setReferenceFileName] = useState('');
  const [referenceError, setReferenceError] = useState('');
  const [referenceMessage, setReferenceMessage] = useState('');
  const backend = useMemo(() => getWebSupabase(), []);

  useEffect(() => {
    if (!backend.client) return undefined;
    backend.client.auth.getSession().then(({ data }) => setAccount(data.session?.user || null));
    const { data } = backend.client.auth.onAuthStateChange((_event, session) => setAccount(session?.user || null));
    return () => data.subscription.unsubscribe();
  }, [backend.client]);

  useEffect(() => {
    let alive = true;
    if (!account || !backend.client) { setCloudHistory([]); return () => { alive = false; }; }
    const refresh = async () => {
      const rows = await listAnalysisRecords(backend.client);
      if (!alive) return;
      const remote = rows.map(mapCloudAnalysis);
      setCloudHistory(remote);
      persist(mergeCloudHistory(readHistory(), rows));
    };
    const bootstrap = async () => {
      await syncLocalAnalyses(backend.client, readHistory().flatMap((entry) => entry.records || []));
      await refresh();
      const syncedReferences = await syncReferenceCatalog(backend.client, readReferences());
      if (alive && syncedReferences) { setReferenceCatalog(syncedReferences); localStorage.setItem(referencesKey, JSON.stringify(syncedReferences)); }
    };
    bootstrap().catch(() => { if (alive) setNotice('Cloud sync will retry when the connection is available.'); });
    const refreshReferences = async () => {
      const rows = await listReferenceDatasets(backend.client);
      const newest = rows[0];
      if (!newest) {
        if (readReferences()?.storage === 'cloud' && alive) { localStorage.removeItem(referencesKey); setReferenceCatalog(null); }
        return;
      }
      if (newest.content_sha256 === readReferences()?.dataset?.contentSha256) return;
      const catalog = await downloadReferenceDataset(backend.client, newest);
      if (alive) { const shared = { ...catalog, storage: 'cloud', cloudId: newest.id }; setReferenceCatalog(shared); localStorage.setItem(referencesKey, JSON.stringify(shared)); }
    };
    const unsubscribe = subscribeToUserChanges(backend.client, account.id, (event) => {
      if (event?.table === 'reference_datasets' || event?.type === 'reconnected') refreshReferences().catch(() => {});
      if (['analyses', 'analysis_predictions', 'reference_matches', 'reports', 'analysis_tombstones'].includes(event?.table) || event?.type === 'reconnected') refresh().catch(() => {});
    });
    const onOnline = () => {
      syncLocalAnalyses(backend.client, readHistory().flatMap((entry) => entry.records || []))
        .then(refresh)
        .then(() => syncReferenceCatalog(backend.client, readReferences()))
        .then((catalog) => { if (catalog) { setReferenceCatalog(catalog); localStorage.setItem(referencesKey, JSON.stringify(catalog)); } })
        .then(refreshReferences).catch(() => {});
    };
    window.addEventListener('online', onOnline);
    return () => { alive = false; unsubscribe(); window.removeEventListener('online', onOnline); };
  }, [backend.client, account]);

  const [registerQuery, setRegisterQuery] = useState('');
  const visibleRecords = useMemo(() => {
    const query = registerQuery.trim().toLowerCase();
    return history.flatMap(entry => entry.records || []).filter(record =>
      [record.id, record.description, record.analysisId, record.classification?.online?.organism,
       record.classification?.online?.accession].some(value => String(value || '').toLowerCase().includes(query)));
  }, [history, registerQuery]);
  const recordCount = useMemo(() => history.reduce((sum, item) => sum + (item.records?.length || 0), 0), [history]);
  const stats = useMemo(() => history.flatMap((entry) => entry.records || []).filter((r) => r.valid).map((r) => r.sequence), [history]);

  function persist(next) { setHistory(next); localStorage.setItem(storageKey, JSON.stringify(next)); }
  function setRefField(key, value) { setReferenceForm((previous) => ({ ...previous, [key]: value })); }
  async function chooseReferenceFile(file) {
    setReferenceError(''); setReferenceMessage('');
    if (!file) return;
    if (file.size > 1024 * 1024) { setReferenceError('Reference FASTA is limited to 1 MiB per import.'); return; }
    try { setReferenceText(await file.text()); setReferenceFileName(file.name); }
    catch { setReferenceError('Could not read the reference FASTA file.'); }
  }
  async function importReferenceSet() {
    setReferenceError(''); setReferenceMessage('');
    const parsed = parseReferenceFasta(referenceText, referenceForm);
    if (!parsed.valid) { setReferenceError(parsed.errors.join(' ')); return; }
    const catalog = { dataset: parsed.dataset, records: parsed.records, sourceFasta: referenceText };
    try {
      localStorage.setItem(referencesKey, JSON.stringify(catalog)); setReferenceCatalog(catalog);
      if (account && backend.client) { const row = await saveReferenceDataset(backend.client, catalog); const shared = { ...catalog, storage: 'cloud', cloudId: row.id }; localStorage.setItem(referencesKey, JSON.stringify(shared)); setReferenceCatalog(shared); setReferenceMessage(`Imported and synced ${parsed.dataset.recordCount} references. SHA-256: ${parsed.dataset.contentSha256}`); }
      else setReferenceMessage(`Imported ${parsed.dataset.recordCount} references locally. Sign in to sync. SHA-256: ${parsed.dataset.contentSha256}`);
    }
    catch (err) { setReferenceError(`Reference was saved locally. Cloud sync will retry when available (${err.message}).`); }
  }
  async function removeReferenceSet() {
    if (!window.confirm('Delete this reference set from this device and your signed-in devices?')) return;
    try {
      if (account && backend.client && referenceCatalog?.cloudId) await deleteReferenceDataset(backend.client, referenceCatalog.cloudId);
      localStorage.removeItem(referencesKey); setReferenceCatalog(null); setReferenceMessage('Reference set deleted from this device and your account.');
    } catch (err) { setReferenceError(`Could not delete the shared reference set (${err.message}).`); }
  }
  async function deleteCloudRecord(id) {
    if (!backend.client || !window.confirm('Delete this cloud analysis and any report files linked to it?')) return;
    try { await deleteAnalysisRecord(backend.client, id); setCloudHistory((items) => items.filter((item) => item.cloudId !== id)); setNotice('Analysis deleted across signed-in devices.'); }
    catch (err) { setNotice(`Could not securely delete this cloud analysis: ${err.message}`); }
  }
  async function submit() {
    setError(''); setNotice(''); setBusy(true);
    try {
      const record = mode === 'sequence' ? analyzeSequence(sequence, { id: 'sequence_1' }) : null;
      let analysis = mode === 'fasta' ? analyzeFasta(sequence) : { valid: record.valid, errors: record.errors || [], records: [record] };
      if (mode === 'sequence' && !analysis.records[0]?.valid) analysis.errors = analysis.records[0]?.errors || ['Enter a valid DNA sequence using IUPAC nucleotide symbols.'];
      if (mode === 'fasta' && !analysis.valid && !analysis.errors.length) analysis.errors = analysis.records.flatMap((r) => r.errors || []);
      if (!analysis.valid) { setResult({ valid: false, errors: analysis.errors }); return; }
      const library = referenceCatalog || archives || await loadArchiveLibrary(import.meta.env.VITE_PYTHON_API_URL).catch(() => null);
      const pythonUrl = import.meta.env.VITE_PYTHON_API_URL;
      let pythonResults = null;
      let workflowWarning = '';
      if (pythonUrl && backend.client && account) {
        try {
          const { data: { session } } = await backend.client.auth.getSession();
          if (session?.access_token) pythonResults = await runPythonAnalysis(pythonUrl, session.access_token, analysis.records, library);
        } catch (err) { workflowWarning = ` Python workflow unavailable (${err.message}); local QC fallback used.`; }
      }
      analysis = { ...analysis, records: analysis.records.map((item, index) => {
        const workflow = pythonResults?.[index];
        return { ...item, ...(workflow ? { sequence: { ...item.sequence, ...workflow.sequence }, inputHash: workflow.inputHash, processedSequenceHash: workflow.processedSequenceHash, preprocessing: workflow.preprocessing, softwareVersion: workflow.softwareVersion } : {}), classification: workflow?.classification || classifyAgainstReferences(item.sequence.normalized, library?.records || []), modelInference: workflow?.modelInference || null, referenceDataset: library?.dataset || null };
      }) };
      setNotice('Checking organism matches. Online searches can take several minutes.');
      for (const item of analysis.records) {
        setResult({ ...item, classification: { ...item.classification, online: { summary: 'Searching for organism matches…' } } });
        item.classification.online = await lookupOrganism(pythonUrl, item.sequence.normalized, (progress) => {
          setNotice(progress.summary);
          setResult({ ...item, classification: { ...item.classification, online: progress } });
        });
      }
      const entry = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), records: analysis.records };
      persist([entry, ...readHistory()]); setResult(analysis.records[0]); setActive('analyze');
      let cloudMessage = '';
      if (account && backend.client) {
        try { for (const item of analysis.records) await saveAnalysisRecord(backend.client, item); cloudMessage = ' Full analysis and sequence synced to your Supabase account.'; }
        catch (err) { cloudMessage = ` Cloud sync queued (${err.message}); this device will retry when reconnected.`; }
      }
      setNotice(`${analysis.records.length} record${analysis.records.length === 1 ? '' : 's'} processed.${workflowWarning}${cloudMessage || ' Saved locally; sign in to sync across devices.'}`);
    } catch (err) {
      setError(err.message || 'Analysis workflow failed.');
    } finally { setBusy(false); }
  }
  async function loadFile(file) {
    setError('');
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setError('File is larger than the 5 MB browser input limit.'); return; }
    try { const value = await file.text(); setSequence(value); setMode(file.name.toLowerCase().endsWith('.fasta') || file.name.toLowerCase().endsWith('.fa') || value.trimStart().startsWith('>') ? 'fasta' : 'sequence'); }
    catch { setError('Could not read this file. Choose a UTF-8 FASTA or text file.'); }
  }
  async function submitAuth(event) {
    event.preventDefault(); setAuthError(''); setAuthBusy(true);
    try {
      if (!backend.client) throw new Error(backend.reason || 'Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in web/.env.local.');
      const result = authMode === 'signup'
        ? await backend.client.auth.signUp({ email: authEmail.trim(), password: authPassword })
        : await backend.client.auth.signInWithPassword({ email: authEmail.trim(), password: authPassword });
      if (result.error) throw result.error;
      if (authMode === 'signup' && !result.data.session) setAuthError('Check your email to confirm registration, then sign in.');
      else { setAccount(result.data.user); setAuthOpen(false); setAuthPassword(''); }
    } catch (err) { setAuthError(err.message || 'Authentication failed.'); }
    finally { setAuthBusy(false); }
  }
  async function signOut() { if (backend.client) await backend.client.auth.signOut(); setAccount(null); }
  const openRecord = (item) => { setResult(item); setActive('analyze'); };

  return <div className="app-shell">
    <aside className="sidebar"><Brand /><div className="workspace-label">WORKSPACE <span className="workspace-status"><i /> {account ? 'SYNC ACTIVE' : 'LOCAL MODE'}</span></div><nav>{nav.map((item) => <button key={item.id} className={`nav-item ${active === item.id ? 'active' : ''}`} onClick={() => { setActive(item.id); setResult(null); }}><Icon>{item.icon}</Icon>{item.label}{item.id === 'analyze' && <span className="nav-plus">+</span>}</button>)}</nav><div className="side-divider" /><div className="sidebar-bottom"><div className="profile-row"><div className="avatar">{account?.email?.[0]?.toUpperCase() || 'R'}</div><div className="profile-copy"><strong>{account?.email || 'Research workspace'}</strong><span>{account ? 'Synced account' : 'This device'}</span></div><button className="more-btn" onClick={() => account ? signOut() : setActive('settings')} aria-label={account ? 'Sign out' : 'Settings'}>{account ? '↗' : '···'}</button></div></div></aside>
    <main className="main-area">
      <header className="topbar"><div className="mobile-brand"><Brand compact /></div><div className="breadcrumb"><span>Pathogen Atlas</span><b>/</b><strong>{nav.find((n) => n.id === active)?.label || 'Settings'}</strong></div><div className="topbar-actions"><span className="system-ready"><i /> {account ? 'Sync connected' : 'Ready for analysis'}</span><button className="button button-top" onClick={() => account ? signOut() : (setAuthMode('signin'), setAuthOpen(true))}>{account ? 'Sign out' : 'Connect account'} <span>↗</span></button></div></header>
      <div className="content">
        {active === 'overview' && <section className="research-desk">
          <header className="desk-header"><div><h1>Analysis workspace</h1><p>Review sequence runs and inspect their supporting evidence.</p></div>
            <button className="button button-primary" onClick={() => { setResult(null); setActive('analyze'); }}>New analysis +</button></header>
          <div className="desk-metrics"><div><span>Saved runs</span><strong>{history.length}</strong></div><div><span>Sequences</span><strong>{recordCount}</strong></div><div><span>Comparison markers</span><strong>{archives?.sources.length ?? '—'}</strong></div></div>
          <section className="desk-register"><div className="desk-toolbar"><h2>Sequence register</h2><label>Find a record<input type="search" value={registerQuery} onChange={event => setRegisterQuery(event.target.value)} placeholder="Sequence, organism or accession" /></label></div>
          {visibleRecords.length ? <div className="table-scroll"><table><thead><tr><th>Sequence</th><th>Organism lookup</th><th>Length</th><th>GC</th><th>Analyzed</th></tr></thead><tbody>{visibleRecords.map(record =>
            <tr key={record.analysisId}><td><button className="table-link" onClick={() => openRecord(record)}>{record.description || record.id}</button></td>
            <td>{record.classification?.online?.organism || record.classification?.online?.summary || 'No online result recorded'}{record.classification?.online?.accession && <small>{record.classification.online.accession}</small>}</td>
            <td>{record.sequence.length.toLocaleString()} bp</td><td>{record.sequence.gcPercent == null ? '—' : record.sequence.gcPercent + '%'}</td><td>{new Date(record.analyzedAt).toLocaleDateString()}</td></tr>)}</tbody></table></div>
          : <p className="desk-empty">{registerQuery ? 'No records match this search.' : 'Your register is empty. Start a new analysis to add a sequence and its results.'}</p>}</section>
          <button className="desk-reference" onClick={() => setActive('references')}><strong>Reference library</strong><span>Browse marker accessions and source records →</span></button>
        </section>}
        {active === 'analyze' && <><div className="page-title"><div><span className="eyebrow">SEQUENCE ANALYSIS</span><h1>Analyze a sequence<span>.</span></h1><p>Analyze sequence quality and search for organism matches. Eligible sequences are sent to NCBI.</p></div></div>
          <div className="analysis-editor"><section className="panel input-panel"><div className="panel-heading"><div><span className="eyebrow">INPUT</span><h3>Sequence source</h3></div><span className="limit-tag">MAX 5 MB</span></div><div className="input-tabs"><button className={mode === 'sequence' ? 'tab-active' : ''} onClick={() => setMode('sequence')}>Paste sequence</button><button className={mode === 'fasta' ? 'tab-active' : ''} onClick={() => setMode('fasta')}>FASTA records</button></div><label className="textarea-label" htmlFor="sequenceInput">{mode === 'fasta' ? 'Paste one or more FASTA records' : 'Paste a nucleotide sequence'}</label><textarea id="sequenceInput" value={sequence} onChange={(e) => setSequence(e.target.value)} placeholder={mode === 'fasta' ? '>sample_01 organism description\nATGCGTACGTAGCTAGCTAA…' : 'ATGCGTACGTAGCTAGCTAACG…'} spellCheck="false" /><div className="input-foot"><span>{sequence.replace(/[\s0-9]/g, '').length.toLocaleString()} symbols</span><label className="file-button">↑ Upload FASTA / TXT<input type="file" accept=".fa,.fasta,.fna,.txt,text/plain" onChange={(e) => loadFile(e.target.files?.[0])} /></label></div>{error && <p className="notice-error">{error}</p>}<div className="input-guidance"><span className="info-circle">i</span><p>Accepts A, C, G, T and all standard IUPAC ambiguity codes. Whitespace is removed; U is normalized to T. Ambiguous bases are <strong>preserved</strong>.</p></div><button className="button button-primary submit-button" onClick={submit} disabled={busy || !sequence.trim()}>{busy ? <><span className="spinner" /> Analyzing…</> : <>Validate and calculate <span>→</span></>}</button></section></div>
          {notice && <div className="notice-success"><span>✓</span>{notice}</div>}{result && <ResultCard result={result} onReport={() => downloadPdf(result)} />}</>}
        {active === 'history' && <><div className="page-title"><div><span className="eyebrow">LOCAL + SHARED ACCOUNT HISTORY</span><h1>Analysis history<span>.</span></h1><p>{account ? 'Account history is shared across your signed-in devices.' : backend.client ? 'Sign in to access your cloud history.' : 'History is stored on this device.'}</p></div><button className="button button-secondary" onClick={() => downloadJson(history, 'pathogen-atlas-history.json')}>Export history ↗</button></div><section className="panel history-panel"><div className="panel-heading"><div><span className="eyebrow">{history.reduce((n, e) => n + (e.records || []).filter((r) => r.storage !== 'cloud').length, 0)} DEVICE-ONLY ANALYSES</span><h3>Not synced yet</h3></div>{history.length > 0 && <button className="text-button text-danger" onClick={() => { if (window.confirm('Clear only the records stored on this browser? Synced records remain in your account.')) persist(history.map((entry) => ({ ...entry, records: (entry.records || []).filter((r) => r.storage === 'cloud') })).filter((entry) => entry.records.length)); }}>Clear device-only records</button>}</div>{!history.some((entry) => (entry.records || []).some((r) => r.storage !== 'cloud')) ? <div className="empty-state"><div className="empty-icon">◷</div><strong>No device-only analyses</strong><p>Offline analyses appear here and upload when this browser reconnects.</p></div> : <div className="table-scroll"><table><thead><tr><th>SEQUENCE</th><th>DATE</th><th>LENGTH</th><th>GC CONTENT</th><th>STATUS</th><th></th></tr></thead><tbody>{history.flatMap((entry) => (entry.records || []).filter((r) => r.storage !== 'cloud').map((record, index) => <tr key={`${entry.id}-${index}`}><td><button className="table-link" onClick={() => openRecord(record)}>{record.description || record.id}</button><small>{record.analysisId?.slice(0, 8)}</small></td><td>{new Date(entry.createdAt).toLocaleDateString()}</td><td>{record.sequence?.length?.toLocaleString() ?? '—'} bp</td><td>{record.sequence?.gcPercent ?? '—'}{record.sequence?.gcPercent != null ? '%' : ''}</td><td><span className="status-pill status-muted">QC COMPLETE</span></td><td><button className="icon-button" onClick={() => downloadCsv(record)} aria-label="Download CSV">↓</button></td></tr>))}</tbody></table></div>}</section>{account && <section className="panel history-panel cloud-history"><div className="panel-heading"><div><span className="eyebrow">SUPABASE / OWNER-SCOPED</span><h3>Cloud analysis history</h3></div><span className="status-pill status-muted">{cloudHistory.length} RECORDS</span></div>{!cloudHistory.length ? <p className="cloud-empty">No cloud records loaded. Apply the supplied schema migration and run an analysis while signed in.</p> : <div className="table-scroll"><table><thead><tr><th>SEQUENCE</th><th>DATE</th><th>LENGTH</th><th>GC CONTENT</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody>{cloudHistory.map((item) => <tr key={item.analysisId}><td><button className="table-link" onClick={() => openRecord(item)}>{item.description}</button><small>{item.analysisId.slice(0, 8)}</small></td><td>{new Date(item.analyzedAt).toLocaleDateString()}</td><td>{item.sequence.length.toLocaleString()} bp</td><td>{item.sequence.gcPercent ?? '—'}{item.sequence.gcPercent == null ? '' : '%'}</td><td><span className="status-pill status-muted">{item.classification.status}</span></td><td><button className="text-button text-danger" onClick={() => deleteCloudRecord(item.cloudId)}>Delete everywhere</button></td></tr>)}</tbody></table></div>}</section>}</>}
        {active === 'references' && <section className="atlas-library">
          <header className="desk-header"><div><h1>Reference library</h1><p>Search public nucleotide records by accession, gene, or organism.</p></div></header>
          <ReferenceCatalog /><section className="desk-register"><div className="desk-toolbar"><h2>Local comparison markers</h2><span>{archives ? archives.sources.length + ' records' : 'Loading records…'}</span></div>
          {archiveError && <p role="status">{archiveError} <button className="text-button" onClick={() => setArchiveAttempt(value => value + 1)}>Retry now</button></p>}
          {archives?.partial && <p role="status">One archive is temporarily unavailable.</p>}
          {archives && <div className="table-scroll"><table><thead><tr><th>Organism</th><th>Accession</th><th>Archive</th><th>Length</th></tr></thead>
          <tbody>{archives.sources.map(row => <tr key={row.accession}><td><i>{row.organism}</i></td><td><a href={row.sourceUrl} target="_blank" rel="noreferrer">{row.accession} ↗</a></td><td>{row.provider}</td><td>{row.length.toLocaleString()} bp</td></tr>)}</tbody></table></div>}</section>
          <details className="catalog-import"><summary>{referenceCatalog ? 'Manage custom reference set' : 'Import a custom reference set'}</summary><section className="panel reference-panel"><div className="panel-heading"><div><span className="eyebrow">LOCAL DATASETS</span><h3>{referenceCatalog?.dataset?.name || 'Optional custom FASTA'}</h3></div><span className="status-pill status-muted">{referenceCatalog?.records?.length || 0} RECORDS</span></div>{referenceCatalog ? <><div className="dataset-details"><div><span>Source</span><a href={referenceCatalog.dataset.sourceUrl} target="_blank" rel="noreferrer">{referenceCatalog.dataset.sourceUrl}</a></div><div><span>Version / release</span><b>{referenceCatalog.dataset.version}</b></div><div><span>License / attribution</span><b>{referenceCatalog.dataset.license} · {referenceCatalog.dataset.attribution}</b></div><div><span>Downloaded / imported</span><b>{referenceCatalog.dataset.downloadedAt} · {new Date(referenceCatalog.dataset.importedAt).toLocaleString()}</b></div><div><span>Observed records</span><b>{referenceCatalog.dataset.recordCount}</b></div><div><span>Content SHA-256</span><code>{referenceCatalog.dataset.contentSha256}</code></div></div><button className="button button-danger" onClick={removeReferenceSet}>Delete local reference set</button></> : <><label className="dataset-file">↑ Choose FASTA reference file<input type="file" accept=".fa,.fasta,.fna,text/plain" onChange={(e) => chooseReferenceFile(e.target.files?.[0])} /></label>{referenceFileName && <p className="file-selected">Selected: {referenceFileName} · {(referenceText.length).toLocaleString()} characters</p>}<div className="reference-form"><label>Dataset name<input value={referenceForm.name} onChange={(e) => setRefField('name', e.target.value)} placeholder="Exact source collection name" /></label><label>Source URL<input value={referenceForm.sourceUrl} onChange={(e) => setRefField('sourceUrl', e.target.value)} placeholder="https:// or ftp:// source record" /></label><label>Version / release<input value={referenceForm.version} onChange={(e) => setRefField('version', e.target.value)} placeholder="Exact source release" /></label><label>License<input value={referenceForm.license} onChange={(e) => setRefField('license', e.target.value)} placeholder="Source license" /></label><label>Attribution<input value={referenceForm.attribution} onChange={(e) => setRefField('attribution', e.target.value)} placeholder="Required citation" /></label><label>Download date<input type="date" value={referenceForm.downloadedAt} onChange={(e) => setRefField('downloadedAt', e.target.value)} /></label></div><p className="dataset-help">FASTA headers must include an accession plus <code>taxid=562 organism=Escherichia_coli</code> for each record. Each sequence is limited to 10,000 nt; imports are limited to 100 records and 1 MiB. Record count and SHA-256 are computed from the file. Enter the source metadata truthfully.</p>{referenceError && <p className="notice-error">{referenceError}</p>}{referenceMessage && <p className="notice-success">{referenceMessage}</p>}<button className="button button-primary" disabled={!referenceText} onClick={importReferenceSet}>Validate provenance and import locally →</button></>}</section></details>
        </section>}
        {active === 'settings' && <><div className="page-title"><div><span className="eyebrow">PREFERENCES / CONFIGURATION</span><h1>Workspace settings<span>.</span></h1><p>Manage your account and stored analyses.</p></div></div><div className="settings-grid"><section className="panel settings-panel"><div className="panel-heading"><div><span className="eyebrow">BACKEND</span><h3>Supabase connection</h3></div><span className="status-pill status-muted">{account ? 'SIGNED IN' : backend.client ? 'SIGN-IN AVAILABLE' : 'DEVICE ONLY'}</span></div><p>{account ? account.email : 'Use the same account on web and mobile to share analysis history.'}</p>{backend.client && !account && <button className="button button-secondary" onClick={() => setAuthOpen(true)}>Sign in</button>}</section><section className="panel settings-panel"><div className="panel-heading"><div><span className="eyebrow">DATA & PRIVACY</span><h3>Sync behavior</h3></div></div><p>Signed-in analyses retain the sequence in your private Supabase account so web and mobile can show the same record. Unsent offline analyses stay on this device until reconnection.</p><button className="button button-danger" disabled={!history.length} onClick={() => { if (window.confirm('Clear records stored on this browser? Synced account records remain available on other devices.')) persist(history.map((entry) => ({ ...entry, records: (entry.records || []).filter((r) => r.storage === 'cloud') })).filter((entry) => entry.records.length)); }}>Clear device-only records</button><div className="settings-foot">Delete a cloud analysis from shared history to remove it from all signed-in sessions.</div></section></div></>}
      </div>
      <footer className="app-footer"><span>PATHOGEN ATLAS <b>·</b> SEQUENCE RESEARCH WORKSPACE</span><span>Not for clinical diagnosis · {new Date().getFullYear()}</span></footer>
    </main>
    {authOpen && <div className="modal-backdrop" role="presentation" onClick={() => setAuthOpen(false)}><section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="authHeading" onClick={(e) => e.stopPropagation()}><button className="modal-close" onClick={() => setAuthOpen(false)} aria-label="Close">×</button><Brand /><span className="eyebrow">SHARED ACCOUNT</span><h2 id="authHeading">{authMode === 'signup' ? 'Create your account' : 'Sign in to Pathogen Atlas'}</h2><p>Sign in to access your analysis history on web and mobile.</p><form onSubmit={submitAuth} className="auth-form"><label>Email<input autoComplete="email" type="email" required value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} placeholder="you@organization.org" /></label><label>Password<input autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'} type="password" minLength={8} required value={authPassword} onChange={(e) => setAuthPassword(e.target.value)} placeholder="At least 8 characters" /></label>{authError && <div className="auth-error">{authError}</div>}<button disabled={authBusy} className="button button-primary modal-button" type="submit">{authBusy ? 'Connecting…' : authMode === 'signup' ? 'Create account →' : 'Sign in →'}</button></form><button className="auth-switch" onClick={() => { setAuthError(''); setAuthMode(authMode === 'signup' ? 'signin' : 'signup'); }}>{authMode === 'signup' ? 'Already have an account? Sign in' : 'New to Pathogen Atlas? Create an account'}</button>{!backend.configured && <div className="modal-config">Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in <code>web/.env.local</code>. Never use a service-role key in a client app.</div>}</section></div>}
  </div>;
}

export default App;
