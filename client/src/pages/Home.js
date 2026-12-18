import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import './Home.css';

const archivePreviewCount = 3;
const typeLabels = { freshman: '迎新赛', championship: '校赛', custom: '其他赛事' };

function tournamentYear(tournament) {
  if (tournament.season_year) return Number(tournament.season_year);
  const year = Number(tournament.created_at?.slice(0, 4));
  return year || null;
}

function tournamentType(tournament) {
  if (typeLabels[tournament.tournament_type] && tournament.tournament_type !== 'custom') {
    return typeLabels[tournament.tournament_type];
  }
  if (/迎新|新生|freshm[ae]n/i.test(tournament.name)) return typeLabels.freshman;
  if (/校赛|championship/i.test(tournament.name)) return typeLabels.championship;
  return typeLabels.custom;
}

function TournamentCard({ tournament, featured }) {
  const metadata = [tournamentYear(tournament), tournamentType(tournament), tournament.is_hidden ? '隐藏' : null]
    .filter(Boolean).join(' · ');
  return (
    <article className={`home-event-card${featured ? ' is-featured' : ''}`}>
      <Link to={`/tournament/${tournament.id}`} aria-label={`进入赛事：${tournament.name}`}>
        <div className="home-event-copy">
          <p>{metadata}</p>
          <h3>{tournament.name}</h3>
        </div>
        <span className="home-event-action">进入赛事 <span aria-hidden="true">→</span></span>
      </Link>
    </article>
  );
}

export default function Home() {
  const [tournaments, setTournaments] = useState([]);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [year, setYear] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  async function fetchTournaments() {
    setLoading(true);
    setLoadError('');
    try {
      const token = localStorage.getItem('token');
      const { data } = await axios.get('/api/tournaments', {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      setTournaments(Array.isArray(data) ? data : []);
    } catch (error) {
      setLoadError(error.response?.data?.error || '暂时无法读取赛事。');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { fetchTournaments(); }, []);

  const ongoing = tournaments.filter(t => t.status === 'ongoing');
  const upcoming = tournaments.filter(t => t.status !== 'ongoing' && t.status !== 'finished');
  const archive = tournaments.filter(t => t.status === 'finished')
    .sort((a, b) => (tournamentYear(b) || 0) - (tournamentYear(a) || 0) || b.id - a.id);
  const years = [...new Set(archive.map(tournamentYear).filter(Boolean))];
  const keywords = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visibleArchive = archiveOpen ? archive.filter(tournament => {
    const season = String(tournamentYear(tournament) || '');
    const searchText = `${season} ${tournament.name} ${tournamentType(tournament)}`.toLowerCase();
    return (!year || season === year) && keywords.every(keyword => searchText.includes(keyword));
  }) : archive.slice(0, archivePreviewCount);

  return (
    <main className="whu-home">
      <header className="home-heading">
        <h1>武汉大学网球赛事</h1>
      </header>
      {loading ? <p className="home-empty" role="status">正在读取赛事…</p> : loadError ? (
        <div className="home-empty" role="alert">
          <p>{loadError}</p>
          <button type="button" className="home-text-button" onClick={fetchTournaments}>重新加载</button>
        </div>
      ) : tournaments.length === 0 ? <p className="home-empty">暂无可查看的赛事。</p> : (
        <>
          {ongoing.length > 0 && (
            <section className="home-section" aria-labelledby="ongoing-events">
              <h2 id="ongoing-events"><span className="home-live-dot" aria-hidden="true" />进行中</h2>
              <div className="home-event-grid home-featured-grid">
                {ongoing.map(tournament => <TournamentCard key={tournament.id} tournament={tournament} featured />)}
              </div>
            </section>
          )}

          {upcoming.length > 0 && (
            <section className="home-section" aria-labelledby="upcoming-events">
              <h2 id="upcoming-events">即将开始</h2>
              <div className="home-event-grid">
                {upcoming.map(tournament => <TournamentCard key={tournament.id} tournament={tournament} />)}
              </div>
            </section>
          )}

          {archive.length > 0 && (
            <section className="home-section" aria-labelledby="archived-events">
              <div className="home-section-heading">
                <h2 id="archived-events">往届赛事</h2>
                {archive.length > archivePreviewCount && (
                  <button type="button" className="home-text-button" aria-expanded={archiveOpen}
                    aria-controls="home-archive-results" onClick={() => setArchiveOpen(open => !open)}>
                    {archiveOpen ? '收起往届赛事' : '查看全部'}
                  </button>
                )}
              </div>
              {archiveOpen && <div className="home-archive-filters">
                <input type="search" aria-label="搜索往届赛事" placeholder="搜索往届赛事，如 2025 迎新"
                  value={query} onChange={event => setQuery(event.target.value)} />
                {years.length > 0 && <select className="whu-compact-select" aria-label="往届赛事年份" value={year} onChange={event => setYear(event.target.value)}>
                  <option value="">全部年份</option>
                  {years.map(season => <option key={season} value={season}>{season} 年</option>)}
                </select>}
              </div>}
              <div id="home-archive-results">
                {visibleArchive.length ? <div className="home-event-grid">
                  {visibleArchive.map(tournament => <TournamentCard key={tournament.id} tournament={tournament} />)}
                </div> : <p className="home-empty" role="status">没有符合条件的往届赛事。</p>}
              </div>
            </section>
          )}
        </>
      )}
    </main>
  );
}
