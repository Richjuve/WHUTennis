import React from 'react';
import {Dropdown} from 'react-bootstrap';

const statuses={ongoing:'进行中',upcoming:'未开始',finished:'已结束'};
export default function TournamentSwitcher({tournaments,currentId,onSelect}) {
  const selected=tournaments.find(t=>String(t.id)===String(currentId));
  return <Dropdown className="whu-tournament-switcher" key={currentId}>
    <Dropdown.Toggle id="workbench-tournament" variant="light" className="whu-tournament-toggle" aria-label={`切换赛事：${selected?.name || '赛事不可用'}`} disabled={!tournaments.length}>
      <span className="whu-tournament-current">{selected?.name || '赛事不可用'}</span>
    </Dropdown.Toggle>
    <Dropdown.Menu className="whu-tournament-menu" role="menu" aria-labelledby="workbench-tournament">
      <Dropdown.Header>切换赛事<span>{tournaments.length} 项赛事</span></Dropdown.Header>
      <div className="whu-tournament-options">
        {tournaments.map(t=>{
          const active=String(t.id)===String(currentId);
          return <Dropdown.Item as="button" key={t.id} active={active} role="menuitemradio" aria-checked={active}
            onClick={()=>{if(!active)onSelect(String(t.id));}}>
            <span className="whu-tournament-copy"><span className="whu-tournament-name">{t.name}</span>
              <span className="whu-tournament-meta">{t.season_year && <span>{t.season_year}</span>}
                <span className={`whu-tournament-status is-${t.status}`}>{statuses[t.status] || '状态待确认'}</span>
                {!!t.is_hidden && <span>未公开</span>}
              </span>
            </span>
            <span className="whu-tournament-check" aria-hidden="true">{active?'✓':''}</span>
          </Dropdown.Item>;
        })}
      </div>
    </Dropdown.Menu>
  </Dropdown>;
}
