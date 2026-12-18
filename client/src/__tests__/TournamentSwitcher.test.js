import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {Simulate} from 'react-dom/test-utils';
import TournamentSwitcher from '../components/TournamentSwitcher';
let host,root;
const tournaments=[{id:12,name:'武汉大学网球迎新赛',season_year:2026,status:'finished'},{id:15,name:'ATP测试赛',season_year:2026,status:'ongoing',is_hidden:1}];
beforeEach(()=>{global.IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
test('shows current event, selected mark and supplementary event information',async()=>{
  await act(async()=>root.render(<TournamentSwitcher tournaments={tournaments} currentId="12" onSelect={()=>{}}/>));
  expect(host.querySelector('.whu-tournament-current').textContent).toBe(tournaments[0].name);
  await act(async()=>Simulate.click(host.querySelector('#workbench-tournament')));
  const options=host.querySelectorAll('[role="menuitemradio"]');
  expect(options[0].getAttribute('aria-checked')).toBe('true');expect(options[1].getAttribute('aria-checked')).toBe('false');
  expect(options[0].textContent).toContain('2026');expect(options[0].textContent).toContain('已结束');
  expect(options[1].textContent).toContain('进行中');expect(options[1].textContent).toContain('未公开');
});
test('selecting a different event invokes existing navigation and closes the menu',async()=>{
  const onSelect=jest.fn();await act(async()=>root.render(<TournamentSwitcher tournaments={tournaments} currentId="12" onSelect={onSelect}/>));
  await act(async()=>Simulate.click(host.querySelector('#workbench-tournament')));
  await act(async()=>Simulate.click(host.querySelectorAll('[role="menuitemradio"]')[1]));
  expect(onSelect).toHaveBeenCalledWith('15');expect(host.querySelector('.dropdown-menu.show')).toBeNull();
});
test('selecting current event does not navigate; missing and empty events are supported',async()=>{
  const onSelect=jest.fn();await act(async()=>root.render(<TournamentSwitcher tournaments={tournaments} currentId="12" onSelect={onSelect}/>));
  await act(async()=>Simulate.click(host.querySelector('#workbench-tournament')));await act(async()=>Simulate.click(host.querySelector('[role="menuitemradio"]')));
  expect(onSelect).not.toHaveBeenCalled();
  await act(async()=>root.render(<TournamentSwitcher tournaments={[]} currentId="99" onSelect={onSelect}/>));
  expect(host.querySelector('button').disabled).toBe(true);expect(host.textContent).toContain('赛事不可用');
});
