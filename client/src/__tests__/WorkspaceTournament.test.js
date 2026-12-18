import {readWorkspaceTournament,rememberWorkspaceTournament,preferredWorkspaceTournament} from '../hooks/workspaceTournament';
const tournaments=[{id:1,status:'ongoing'},{id:2,status:'finished'},{id:3,status:'upcoming'}];
beforeEach(()=>localStorage.clear());
afterEach(()=>jest.restoreAllMocks());
test('remembers selection per account and restores finished events ahead of ongoing events',()=>{
  rememberWorkspaceTournament(10,2,tournaments);rememberWorkspaceTournament(20,3,tournaments);
  expect(readWorkspaceTournament(10)).toBe('2');expect(readWorkspaceTournament(20)).toBe('3');
  expect(preferredWorkspaceTournament(tournaments,readWorkspaceTournament(10)).id).toBe(2);
});
test('deleted or unavailable event falls back without saving an invalid route',()=>{
  rememberWorkspaceTournament(10,2,tournaments);rememberWorkspaceTournament(10,999,tournaments);
  expect(readWorkspaceTournament(10)).toBe('2');
  expect(preferredWorkspaceTournament(tournaments.filter(t=>t.id!==2),'2').id).toBe(1);
  expect(preferredWorkspaceTournament([],null)).toBeUndefined();
  expect(preferredWorkspaceTournament(tournaments.filter(t=>t.id!==1),null).id).toBe(3);
});
test('browser storage failures and signed-out users are supported',()=>{
  expect(readWorkspaceTournament(null)).toBeNull();
  jest.spyOn(Storage.prototype,'getItem').mockImplementation(()=>{throw Error('blocked');});
  jest.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('blocked');});
  expect(readWorkspaceTournament(10)).toBeNull();expect(()=>rememberWorkspaceTournament(10,2,tournaments)).not.toThrow();
});
