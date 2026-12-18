import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {Simulate} from 'react-dom/test-utils';
import {MemoryRouter} from 'react-router-dom';
import axios from 'axios';
import {CareerOverview,HeadToHead,TournamentStatistics} from '../components/TennisStatistics';
jest.mock('axios');
let host,root;
beforeEach(()=>{global.IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);axios.isCancel=()=>false;});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();jest.clearAllMocks();});
const render=async element=>{await act(async()=>root.render(<MemoryRouter future={{v7_startTransition:true,v7_relativeSplatPath:true}}>{element}</MemoryRouter>));};
const m={id:1,a:'Alex',b:'Bob',won:true,year:2026,tournament_id:12,tournament:'迎新赛',stage:'决赛',discipline:'singles',score_detail:JSON.stringify({sets:[[6,3]]})};
test('career has W/L buttons, recent score details and separate discipline filters',async()=>{
  const profile={career:[m,{...m,id:2,won:false,discipline:'doubles'}],registrations:[{tournament_id:12,season_year:2026,projects:[{event_type:'mens_singles'}],achievements:[{discipline:'singles',label:'冠军',final:true,event:'男单'}]}]};
  await render(<CareerOverview profile={profile}/>);
  const badge=host.querySelector('.tennis-form-badge');expect(badge.textContent).toBe('W');
  await act(async()=>Simulate.click(badge));expect(host.querySelector('.tennis-stat-record').textContent).toContain('6–3');
  await act(async()=>Simulate.click([...host.querySelectorAll('button')].find(b=>b.textContent==='双打')));
  expect(host.querySelector('.tennis-form-badge').textContent).toBe('L');expect(host.querySelector('.tennis-stat-record')).toBeNull();
});
test('first encounter and populated H2H are rendered without altering score typography',async()=>{
  axios.get.mockResolvedValue({data:{available:true,a:'Alex',b:'Bob',total:0,wins:[0,0],matches:[]}});
  await render(<HeadToHead matchId={1}/>);expect(host.textContent).toContain('双方首次交手');
  axios.get.mockResolvedValue({data:{available:true,a:'Alex',b:'Bob',total:2,wins:[1,1],matches:[m,{...m,id:2}]}});
  await render(<HeadToHead matchId={2}/>);expect(host.querySelectorAll('.whu-set-score')).toHaveLength(2);expect(host.querySelector('summary').textContent).toContain('1');
});
test('tournament recap handles empty data and project selection',async()=>{
  const data={tournament:{status:'finished'},provisional:true,events:[{id:3,name:'男单'}],summary:{players:0,colleges:0,completed:0,total:0},placings:[],colleges:[]};
  axios.get.mockResolvedValue({data});await render(<TournamentStatistics tournamentId={12}/>);
  expect(host.textContent).toContain('赛事回顾');expect(host.textContent).toContain('成绩暂定');expect(host.textContent).toContain('暂无报名数据');
  await act(async()=>Simulate.click(host.querySelector('.whu-choice-select .dropdown-toggle')));
  const options=host.querySelectorAll('[role="menuitemradio"]');expect(options[0].getAttribute('aria-checked')).toBe('true');
  await act(async()=>Simulate.click(options[1]));
  expect(axios.get.mock.calls.at(-1)[0]).toContain('event_id=3');
});
