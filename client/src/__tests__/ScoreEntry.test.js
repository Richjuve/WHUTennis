import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {Simulate} from 'react-dom/test-utils';
import axios from 'axios';
import ScoreModal from '../components/ScoreModal';
import {checkScore} from '../components/scoreEntryRules';
jest.mock('axios');jest.mock('../components/MatchDetails',()=>()=>null);
let host,root;
const match={id:1,player1_name:'Alex',player2_name:'Bob',match_number:8};
const config={bestOfSets:1,gamesPerSet:6};
beforeEach(()=>{global.IS_REACT_ACT_ENVIRONMENT=true;axios.get.mockResolvedValue({data:{}});host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();jest.clearAllMocks();});
const render=async(save=jest.fn().mockResolvedValue({}))=>{await act(async()=>root.render(<ScoreModal match={match} tournamentConfig={config} show onHide={()=>{}} onSaved={()=>{}} user={{role:'admin'}} saveResult={save}/>));};
const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent===text);
const click=async text=>{await act(async()=>Simulate.click(button(text)));};
const input=async(name,value)=>{await act(async()=>Simulate.change(document.querySelector(`[aria-label="${name} 第 1 盘比分"]`),{target:{value}}));};
test('mode switch retains draft and fixed workspace; WO requires explicit losing side and excludes score draft',async()=>{
  const save=jest.fn().mockResolvedValue({});await render(save);
  const workspace=document.querySelector('.score-entry-workspace');
  await input('Alex','6');await input('Bob','3');await click('弃权 W/O');
  expect(document.querySelector('.score-entry-workspace')).toBe(workspace);expect(document.querySelector('table')).toBeNull();
  await click('保存比分');expect(save).not.toHaveBeenCalled();expect(document.querySelector('[role="alert"]').textContent).toContain('选择');
  await act(async()=>Simulate.click(document.querySelectorAll('.score-entry-parties button')[1]));
  await click('正常完赛');expect(document.querySelector('[aria-label="Alex 第 1 盘比分"]').value).toBe('6');
  await click('弃权 W/O');await click('保存比分');
  expect(JSON.parse(save.mock.calls[0][0].score_detail)).toEqual({walkover:true,winnerWalkover:1,walkoverType:'wo'});
});
test('RET permits incomplete scores and derives winner from retiring side',async()=>{
  const save=jest.fn().mockResolvedValue({});await render(save);await click('退赛 RET');
  await act(async()=>Simulate.click(document.querySelectorAll('.score-entry-parties button')[0]));
  await input('Alex','4');await input('Bob','1');await click('保存比分');
  expect(JSON.parse(save.mock.calls[0][0].score_detail)).toEqual({walkover:true,winnerWalkover:2,walkoverType:'ret',sets:[['4','1']]});
});
test('failed save keeps entered scores and reports an inline error',async()=>{
  await render(jest.fn().mockRejectedValue(Error('offline')));await input('Alex','6');await input('Bob','3');await click('保存比分');
  expect(document.querySelector('[role="alert"]').textContent).toContain('输入已保留');expect(document.querySelector('[aria-label="Alex 第 1 盘比分"]').value).toBe('6');
});
test('normal validation handles short sets, deciding tiebreaks and extra sets',()=>{
  expect(checkScore([['4','3']],{bestOfSets:1,gamesPerSet:4}).side).toBe(1);
  expect(checkScore([['6','4'],['3','6'],['10','8']],{bestOfSets:3,gamesPerSet:6,decidingSet:{mode:'super_tiebreak'}}).side).toBe(1);
  expect(checkScore([['6','4'],['6','3'],['1','0']],{bestOfSets:3}).error).toBeTruthy();
  expect(checkScore([['','7']],{format:'match_tiebreak',target:7}).error).toBeTruthy();
});
