import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {Simulate} from 'react-dom/test-utils';
import RefreshButton from '../components/RefreshButton';
let host,root;
beforeEach(()=>{global.IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
test('refresh disables during the request and shows success only after completion',async()=>{
  let resolve;const onRefresh=jest.fn(()=>new Promise(r=>{resolve=r;}));
  await act(async()=>root.render(<RefreshButton onRefresh={onRefresh}/>));
  const button=host.querySelector('button');await act(async()=>Simulate.click(button));
  expect(button.disabled).toBe(true);expect(button.getAttribute('aria-busy')).toBe('true');
  await act(async()=>resolve());expect(button.className).toContain('is-success');expect(button.disabled).toBe(false);
});
test('failed refresh shows an accessible error and permits retry',async()=>{
  await act(async()=>root.render(<RefreshButton onRefresh={()=>Promise.reject(Error('offline'))}/>));
  await act(async()=>Simulate.click(host.querySelector('button')));
  expect(host.querySelector('button').getAttribute('aria-label')).toContain('刷新失败');expect(host.querySelector('[role="status"]').textContent).toContain('重试');
});
