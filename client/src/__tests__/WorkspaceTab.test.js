import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {Simulate} from 'react-dom/test-utils';
import useWorkspaceTab from '../hooks/useWorkspaceTab';
let host,root;
function Probe({user=1,tournament=12,view=null}) {
  const [tab,select]=useWorkspaceTab(user,tournament,view);
  return <><output>{tab}</output>{['entries','stages','schedule','results','ties'].map(value=><button key={value} onClick={()=>select(value)}>{value}</button>)}</>;
}
const render=props=>act(()=>root.render(<Probe {...props}/>));
const current=()=>host.querySelector('output').textContent;
const select=value=>act(()=>Simulate.click([...host.querySelectorAll('button')].find(b=>b.textContent===value)));
beforeEach(()=>{global.IS_REACT_ACT_ENVIRONMENT=true;localStorage.clear();host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();jest.restoreAllMocks();});
test('first visit defaults to entries, and saved tab survives remount',()=>{
  render();expect(current()).toBe('entries');select('schedule');act(()=>root.unmount());root=createRoot(host);render();expect(current()).toBe('schedule');
});
test('accounts and tournaments have independent remembered tabs',()=>{
  render();select('results');render({user:2});expect(current()).toBe('entries');select('stages');
  render({user:1,tournament:15});expect(current()).toBe('entries');select('schedule');
  render({user:1});expect(current()).toBe('results');render({user:2});expect(current()).toBe('stages');
});
test('explicit destination overrides memory and allows subsequent tab changes',()=>{
  render();select('schedule');render({view:'results'});expect(current()).toBe('results');select('entries');expect(current()).toBe('entries');
});
test('invalid stored or requested tabs fall back; auxiliary team view saves entries',()=>{
  localStorage.setItem('whu.workspace.tab.1.12','invalid');render({view:'unknown'});expect(current()).toBe('entries');
  select('ties');expect(localStorage.getItem('whu.workspace.tab.1.12')).toBe('entries');
});
test('unavailable browser storage does not prevent navigation',()=>{
  jest.spyOn(Storage.prototype,'getItem').mockImplementation(()=>{throw Error('blocked');});
  jest.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('blocked');});
  render();expect(current()).toBe('entries');select('stages');expect(current()).toBe('stages');
});
