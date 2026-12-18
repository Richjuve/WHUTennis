import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {Simulate} from 'react-dom/test-utils';
import {MemoryRouter} from 'react-router-dom';
import {NavBar} from '../App';
import {useAuth} from '../context/AuthContext';
jest.mock('../context/AuthContext',()=>({__esModule:true,default:({children})=>children,useAuth:jest.fn()}));
jest.mock('../pages/Home',()=>()=>null);
jest.mock('../pages/Login',()=>()=>null);
jest.mock('../pages/TournamentDetail',()=>()=>null);
jest.mock('../pages/AdminDashboard',()=>()=>null);
let host,root;
beforeEach(()=>{global.IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();});
function render(user=null,logout=jest.fn()) {useAuth.mockReturnValue({user,logout});act(()=>root.render(<MemoryRouter future={{v7_startTransition:true,v7_relativeSplatPath:true}}><NavBar /></MemoryRouter>));}
test('guest navigation keeps branding and shows staff login without workspace',()=>{
  render();expect(host.textContent).toContain('工作人员登录');expect(host.textContent).not.toContain('工作台');
  const brand=host.querySelector('.navbar-brand');expect(brand.textContent).toBe('WHU Tennis');expect(brand.style.fontFamily).toBe('Futura');expect(brand.style.color).toBe('rgb(214, 178, 94)');
});
test('mobile menu expands and closes even when selecting the current route',()=>{
  render({name:'Admin',role:'admin'});
  const toggle=host.querySelector('.navbar-toggler');act(()=>Simulate.click(toggle));expect(toggle.getAttribute('aria-expanded')).toBe('true');
  act(()=>Simulate.click(host.querySelector('.whu-nav-links a')));expect(toggle.getAttribute('aria-expanded')).toBe('false');
});
test.each([['admin','管理员'],['referee','工作人员 · 裁判'],['venue_manager','工作人员 · 场地管理']])('account menu supports role %s and logout',(role,label)=>{
  const logout=jest.fn();render({name:'Test User',role},logout);
  expect(host.textContent).toContain('工作台');act(()=>Simulate.click(host.querySelector('#nav-account')));
  expect(host.querySelector('.dropdown-menu.show').textContent).toContain(label);
  const exit=[...host.querySelectorAll('button')].find(b=>b.textContent==='退出登录');act(()=>Simulate.click(exit));expect(logout).toHaveBeenCalledTimes(1);
});
