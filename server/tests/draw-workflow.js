// Run with: node server/tests/draw-workflow.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'whu-draw-'));
process.env.TENNIS_DATABASE_PATH = path.join(temp,'simulation.db');
const db = require('../db');
const express = require('express');
const bcrypt = require('bcryptjs');
const xlsx = require('xlsx');
const app = express();
app.use(express.json());
for (const name of ['auth','tournaments','events','entries','players','teams','stages','draws','schedule','matches']) {
  app.use('/'+name, require('../routes/'+name));
}
async function test() {
  while(!db.ready) await pause(20);
  db.prepare('INSERT INTO users(name,username,password_hash,role) VALUES(?,?,?,?)')
    .run('Test','simulation',bcrypt.hashSync('test-only',4),'admin');
  db.prepare('INSERT INTO users(name,username,password_hash,role) VALUES(?,?,?,?)')
    .run('Referee','referee',bcrypt.hashSync('test-only',4),'referee');
  let token;
  async function request(url,body,status,method) {
    const { IncomingMessage, ServerResponse } = require('node:http');
    const req = new IncomingMessage(new (require('node:net').Socket)());
    req.method = method || (body ? 'POST' : 'GET');
    req.url = url;
    if (body?.xlsx) {
      const boundary = 'whu-simulated-form';
      const field = (name,value) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
      const raw = Buffer.concat([
        Buffer.from(field('event_id',body.event_id)+field('mode',body.mode || 'preview')+
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="roster.xlsx"\r\nContent-Type: application/octet-stream\r\n\r\n`),
        body.xlsx,
        Buffer.from(`\r\n--${boundary}--\r\n`)
      ]);
      req.headers['content-type']='multipart/form-data; boundary='+boundary;
      req.headers['content-length']=String(raw.length);
      req.complete = true;
      req.push(raw);
      req.push(null);
    } else req.body = body;
    req.headers.authorization = 'Bearer '+(token || '');
    const response = new ServerResponse(req);
    const content = await new Promise((resolve,reject) => {
      response.end = data => resolve(data);
      app.handle(req,response,reject);
    });
    assert.ok(status ? response.statusCode===status : response.statusCode<300,url+' '+content);
    if (url.startsWith('/entries/template/') && !status) return content;
    return response.getHeader('Content-Type')?.includes('json') ? JSON.parse(content) : String(content);
  }
  {
    token=(await request('/auth/login',{username:'simulation',password:'test-only'})).token;
    const adminToken=token;
    const staffToken=(await request('/auth/login',{username:'referee',password:'test-only'})).token;
    const account={name:'Test official',username:'court-lead',role:'referee',password:'hello-tennis'};
    await request('/auth/users',{...account,password:''},400);
    await request('/auth/users',account);
    await request('/auth/users',account,400);
    const created=(await request('/auth/users')).find(user=>user.username===account.username);
    await request('/auth/users/'+created.id,{name:account.name,username:'shift-lead'},undefined,'PUT');
    await request('/auth/login',{username:account.username,password:account.password},401);
    assert.equal((await request('/auth/login',{username:'shift-lead',password:account.password})).user.id,created.id);
    await request('/auth/users/'+created.id,{name:account.name,username:'shift-lead',password:'new-tennis'},undefined,'PUT');
    assert.ok((await request('/auth/login',{username:'shift-lead',password:'new-tennis'})).token);
    const config={format:'sets',bestOfSets:1,gamesPerSet:4};
    const tournament_id=(await request('/tournaments',{name:'模拟赛',scoring_config:config})).id;
    assert.ok(tournament_id);
    for(const type of ['mens_singles','open_doubles','team']) {
      const event_id=(await request('/events',{tournament_id,name:type,event_type:type})).id;
      const makeStage=async kind=>(await request('/stages',{tournament_id,event_id,name:kind,type:kind,scoring_config:config})).id;
      const group=await makeStage('group'), knockout=await makeStage('knockout');
      for(let i=0;i<4;i++) {
        if(type==='team') {
          await request('/teams',{event_id,college:'队'+i}); continue;
        }
        const player_ids=[];
        for(let j=0;j<(type==='open_doubles'?2:1);j++) {
          player_ids.push((await request('/players',{tournament_id,name:'P'+i+'-'+j,gender:'男'})).id);
        }
        await request('/entries',{event_id,player_ids,entry_type:player_ids.length===2?'pair':'individual'});
      }
      const ids=(await request('/draws/'+group+'/entries')).map(e=>e.id);
      const view=id=>request('/draws/'+id);
      const act=(id,action,body,status)=>request('/draws/'+id+'/'+action,body,status);
      await act(group,'group',{ids:ids.slice(0,2),name:'A'});
      await act(group,'group',{ids:ids.slice(2),name:'B'});
      const score_detail=JSON.stringify({sets:[type==='team'?[2,1]:[4,3]]});
      async function score(id,m) {await act(id,'score',{match:m.id,score_detail,previous:null});}
      let table=await view(group);
      for(const m of table.matches) await score(group,m);
      table=await view(group);
      assert.ok(table.groups.every(g=>g.complete && g.rows[0].wins===1));
      const groupMatch=table.matches[0];
      const flippedGroupScore=JSON.stringify({sets:[type==='team'?[1,2]:[3,4]]});
      token=staffToken;
      await act(group,'score',{match:groupMatch.id,previous:score_detail,score_detail:flippedGroupScore},400);
      token=adminToken;
      const options={count:2,target:knockout,third:true,previous:table.groups.map(g=>g.revision)};
      await act(group,'qualify',options);
      await act(group,'qualify',options,400);
      await act(group,'score',{match:groupMatch.id,previous:score_detail,score_detail:flippedGroupScore});
      assert.equal((await view(knockout)).matches.length,0);
      assert.equal((await view(group)).locked,false);
      await act(group,'score',{match:groupMatch.id,previous:flippedGroupScore,score_detail});
      table=await view(group);
      options.previous=table.groups.map(g=>g.revision);
      await act(group,'qualify',options);
      let draw=await view(knockout);
      const semis=draw.matches.filter(m=>m.round==='1');
      assert.deepEqual(semis.map(m=>m.qualification_pairing),['A1–B2','A2–B1']);
      assert.ok(semis.every(m=>Number.isInteger(m.match_number)));
      const publicMatches=await request('/matches/by-tournament/'+tournament_id);
      assert.equal(publicMatches.find(m=>m.id===semis[0].id).qualification_pairing,'A1–B2');
      assert.deepEqual(semis.map(m=>[m.player1_entry_id,m.player2_entry_id]),[[ids[0],ids[3]],[ids[1],ids[2]]]);
      for(const m of semis) {
        await score(knockout,m);
        await act(knockout,'confirm',{match:m.id,previous:score_detail});
      }
      const [semi]=semis;
      const corrected=JSON.stringify({sets:[type==='team'?[0,2]:[2,4]]});
      const correction={match:semi.id,previous:score_detail,score_detail:corrected};
      token=staffToken;
      await act(knockout,'score',correction,400);
      await request('/matches/'+semi.id,{score_detail:corrected},409,'PUT');
      token=adminToken;
      await act(knockout,'score',correction);
      draw=await view(knockout);
      const final=draw.matches.find(m=>m.round==='2');
      const bronze=draw.matches.find(m=>m.round==='third_place');
      assert.equal(final.player1_entry_id,semi.player2_entry_id);
      assert.equal(bronze.player1_entry_id,semi.player1_entry_id);
      for(const round of ['2','third_place']) {
        const m=draw.matches.find(m=>m.round===round);
        assert.ok(m.player1_entry_id && m.player2_entry_id);
        await score(knockout,m); await act(knockout,'confirm',{match:m.id,previous:score_detail});
      }
      await act(knockout,'score',{match:semi.id,previous:corrected,score_detail},400);
      const sameWinner=JSON.stringify({sets:[type==='team'?[1,2]:[3,4]]});
      await act(knockout,'score',{match:semi.id,previous:corrected,score_detail:sameWinner});
      assert.equal((await view(knockout)).matches.find(m=>m.id===semi.id).score_detail,sameWinner);
      assert.ok((await view(knockout)).matches.every(m=>m.advance_confirmed));
      const amendedGroupScore=JSON.stringify({sets:[type==='team'?[2,0]:[4,2]]});
      await act(group,'score',{match:groupMatch.id,previous:score_detail,score_detail:amendedGroupScore});
      await act(group,'score',{match:groupMatch.id,previous:amendedGroupScore,score_detail:flippedGroupScore},400);
      assert.equal((await view(group)).matches.find(m=>m.id===groupMatch.id).score_detail,amendedGroupScore);
      await act(group,'score',{match:groupMatch.id,previous:amendedGroupScore,score_detail});
      assert.ok((await view(knockout)).matches.every(m=>m.advance_confirmed));

      const statusPath='/events/'+event_id+'/results-status';
      let finalStatus=await request(statusPath);
      assert.deepEqual(finalStatus.blockers,[]);
      assert.equal(finalStatus.placings.length,1);
      token=staffToken;
      await request('/events/'+event_id+'/results/confirm',{previous:finalStatus.revision},403);
      token=adminToken;
      await request('/events/'+event_id+'/results/confirm',{previous:'outdated'},400);
      await request('/events/'+event_id+'/results/confirm',{previous:finalStatus.revision});
      finalStatus=await request(statusPath);
      assert.equal(finalStatus.event.results_locked,true);
      assert.equal(finalStatus.logs[0].action,'confirm');
      assert.equal(finalStatus.logs[0].operator_name,'Test');
      assert.ok(finalStatus.logs[0].created_at);
      assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(tournament_id).status,'upcoming');
      assert.throws(()=>db.prepare('UPDATE entries SET seed=99 WHERE id=?').run(ids[0]),/最终成绩/);
      const lockedMatch=(await view(knockout)).matches.find(m=>m.round==='2');
      await request('/matches/'+lockedMatch.id,{score_detail},409,'PUT');

      await act(group,'score',{match:groupMatch.id,previous:score_detail,score_detail:amendedGroupScore},409);
      await act(knockout,'reset',{},409);
      assert.equal((await view(group)).matches.find(m=>m.id===groupMatch.id).score_detail,score_detail);
      const isolatedEvent=(await request('/events',{tournament_id,name:'独立项目',event_type:'mens_singles'})).id;
      await request('/stages',{tournament_id,event_id:isolatedEvent,name:'可编辑阶段',type:'group'});
      const resultRows=await request('/schedule/'+tournament_id+'/results');
      assert.ok(resultRows.filter(m=>m.event_id===event_id).every(m=>m.event_results_locked===1));
      token=staffToken;
      await request('/events/'+event_id+'/results/unlock',{previous:finalStatus.revision},403);
      token=adminToken;
      await request('/events/'+event_id+'/results/unlock',{previous:finalStatus.revision});
      finalStatus=await request(statusPath);
      assert.equal(finalStatus.event.results_locked,false);
      assert.deepEqual(finalStatus.logs.map(log=>log.action),['unlock','confirm']);
      await act(group,'score',{match:groupMatch.id,previous:score_detail,score_detail});
      const straight=await makeStage('knockout');
      await act(straight,'draw',{ids:ids.slice(0,3),third:false});
      assert.equal((await view(straight)).matches.filter(m=>m.status==='bye').length,1);
      finalStatus=await request(statusPath);
      assert.ok(finalStatus.blockers.length>0);
      await request('/events/'+event_id+'/results/confirm',{previous:finalStatus.revision},400);

      if (type==='mens_singles') {
        const tied=await makeStage('group'), target=await makeStage('knockout');
        await act(tied,'group',{ids:ids.slice(0,3),name:'三人组'});
        for(const m of (await view(tied)).matches) {
          const reverse=m.player1_entry_id===ids[0] && m.player2_entry_id===ids[2];
          await act(tied,'score',{match:m.id,score_detail:JSON.stringify({sets:[reverse?[0,4]:[4,0]]})});
        }
        const tiedGroup=(await view(tied)).groups[0];
        assert.ok(tiedGroup.rows.every(r=>r.tied));
        await act(tied,'qualify',{count:2,target,previous:[tiedGroup.revision]},400);
        await act(tied,'tie',{group:tiedGroup.id,ids:ids.slice(0,3).reverse(),previous:tiedGroup.revision});
        const decided=(await view(tied)).groups[0];
        assert.equal(decided.rows[0].id,ids[2]);
        await act(tied,'qualify',{count:2,target,previous:[decided.revision]});
        await act(target,'reset',{});
        await act(tied,'qualify',{count:4,target,previous:[decided.revision]},400);
        await act(tied,'qualify',{count:3,target,previous:[decided.revision]});
        const allQualified=(await view(target)).matches.filter(m=>m.round==='1')
          .flatMap(m=>[m.player1_entry_id,m.player2_entry_id]).filter(Boolean);
        assert.deepEqual(new Set(allQualified),new Set(ids.slice(0,3)));
        await act(target,'reset',{});
        assert.equal((await view(tied)).locked,false);
        const large=await makeStage('group'), finalStage=await makeStage('knockout');
        for(let i=4;i<16;i++) {
          const player=(await request('/players',{tournament_id,name:'Q'+i,gender:'男'})).id;
          ids.push((await request('/entries',{event_id,player_ids:[player]})).id);
        }
        const editable=await makeStage('group');
        for(let i=0;i<5;i++) await act(editable,'group',{ids:ids.slice(i*2,i*2+2),name:'ABCDE'[i]});
        const before=await view(editable);
        const groupC=before.groups[2], originalMatch=before.matches.find(m=>m.group_id===groupC.id);
        const edit={group:groupC.id,ids:[...ids.slice(4,6),ids[10]],previous:groupC.revision};
        await act(editable,'edit-group',edit);
        const after=await view(editable);
        assert.equal(after.groups.map(g=>g.name).join(''),'ABCDE');
        assert.equal(after.matches.filter(m=>m.group_id===groupC.id).length,3);
        assert.deepEqual(after.matches.find(m=>m.id===originalMatch.id),originalMatch);
        await act(editable,'edit-group',edit,400);
        const previous=after.groups.map(g=>g.id);
        const reordered=previous.slice();
        [reordered[2],reordered[1]]=[reordered[1],reordered[2]];
        await act(editable,'reorder-groups',{ids:reordered,previous});
        assert.equal((await view(editable)).groups.map(g=>g.name).join(''),'ACBDE');
        await score(editable,originalMatch);
        await act(editable,'edit-group',{...edit,previous:(await view(editable)).groups.find(g=>g.id===groupC.id).revision},400);
        console.log('In-place group editing and persisted ordering passed');
        for(let i=0;i<8;i++) await act(large,'group',{ids:ids.slice(i*2,i*2+2),name:String.fromCharCode(65+i)});
        for(const m of (await view(large)).matches) await score(large,m);
        await act(large,'qualify',{count:2,target:finalStage,previous:(await view(large)).groups.map(g=>g.revision)});
        const rounds=(await view(finalStage)).matches;
        assert.equal(rounds.length,15);
        const first=rounds.filter(m=>m.round==='1').flatMap(m=>[m.player1_entry_id,m.player2_entry_id]);
        for(let i=0;i<8;i++) assert.notEqual(first.indexOf(ids[2*i])<8,first.indexOf(ids[2*i+1])<8);
        const source=await view(large);
        const redo={count:2,target:finalStage,fixedCross:true,redraw:source.qualification.revision,
          previous:source.groups.map(g=>g.revision)};
        // A booking blocks replacement and leaves the original draw intact.
        const oldMatch=rounds.find(m=>m.round==='1');
        db.prepare("INSERT INTO match_schedule(match_id,starts_at,ends_at,venue,court) VALUES(?,'2027-05-01T08:00','2027-05-01T09:00','桂园','1号场')").run(oldMatch.id);
        await act(large,'qualify',redo,400);
        assert.equal((await view(finalStage)).redraw.revision,redo.redraw);
        db.prepare('DELETE FROM match_schedule WHERE match_id=?').run(oldMatch.id);
        await act(large,'qualify',redo);
        const fixed=await view(finalStage);
        assert.deepEqual(fixed.matches.filter(m=>m.round==='1').map(m=>[m.player1_entry_id,m.player2_entry_id]),
          [[0,13],[2,15],[4,9],[6,11],[10,7],[8,5],[14,3],[12,1]].map(pair=>pair.map(i=>ids[i])));
        assert.equal((await view(large)).qualification.fixedCross,true);
        const fixedManual=fixed.matches.filter(m=>m.round==='1').flatMap(m=>[m.player1_entry_id,m.player2_entry_id]);
        [fixedManual[1],fixedManual[3]]=[fixedManual[3],fixedManual[1]];
        await act(large,'qualify',{...redo,redraw:fixed.redraw.revision,slots:fixedManual});
        const adjusted=await view(finalStage);
        assert.equal(adjusted.matches.find(m=>m.round==='1').player2_entry_id,fixedManual[1]);
        await act(large,'qualify',redo,400);
        await score(finalStage,adjusted.matches.find(m=>m.round==='1'));
        await act(large,'qualify',{...redo,redraw:adjusted.redraw.revision},400);
        const direct=await makeStage('knockout');
        await act(direct,'draw',{ids:ids.slice(0,4)});
        const directBefore=await view(direct);
        await act(direct,'draw',{ids:ids.slice(0,4).reverse(),redraw:directBefore.redraw.revision});
        assert.equal((await view(direct)).matches.find(m=>m.round==='1').player1_entry_id,ids[3]);
        const seededGroup=await makeStage('group'), seededFinal=await makeStage('knockout');
        const seededIds=ids.slice(0,16);
        for(let i=0;i<16;i++){
          const player=(await request('/players',{tournament_id,name:'Seed test '+i,gender:'男'})).id;
          seededIds.push((await request('/entries',{event_id,player_ids:[player]})).id);
        }
        for(let i=0;i<16;i++){
          db.prepare('UPDATE entries SET seed=? WHERE id=?').run(17-i,seededIds[i]);
          await act(seededGroup,'group',{ids:[seededIds[i],seededIds[i+16]],name:String.fromCharCode(65+i)});
        }
        // The original No. 1 finishes second, so it must not receive a knockout seed.
        db.prepare('UPDATE entries SET seed=1 WHERE id=?').run(seededIds[16]);
        for(const m of (await view(seededGroup)).matches) await score(seededGroup,m);
        const seedGroups=(await view(seededGroup)).groups;
        await act(seededGroup,'qualify',{count:2,target:seededFinal,seededCross:true,previous:seedGroups.map(g=>g.revision)});
        let seededFirst=(await view(seededFinal)).matches.filter(m=>m.round==='1');
        assert.deepEqual(seededFirst.map(m=>m.player1_seed),[1,16,9,8,4,13,12,5,6,11,14,3,7,10,15,2]);
        assert.equal(seededFirst[0].player1_entry_id,seededIds[15]);
        assert.ok(seededFirst.every(m=>m.player2_seed===null));
        for(let i=0;i<16;i++){
          assert.notEqual(seededFirst.findIndex(m=>m.player1_entry_id===seededIds[i])<8,
            seededFirst.findIndex(m=>m.player2_entry_id===seededIds[i+16])<8);
        }
        assert.equal((await view(seededGroup)).qualification.seededCross,true);
        const seededSource=await view(seededGroup);
        const seedSlots=seededFirst.flatMap(m=>[m.player1_entry_id,m.player2_entry_id]);
        [seedSlots[1],seedSlots[3]]=[seedSlots[3],seedSlots[1]];
        await act(seededGroup,'qualify',{count:2,target:seededFinal,seededCross:true,slots:seedSlots,
          redraw:seededSource.qualification.revision,previous:seededSource.groups.map(g=>g.revision)});
        const manualSeeded=await view(seededFinal);
        assert.equal(manualSeeded.matches.find(m=>m.round==='1').player2_entry_id,seedSlots[1]);
        assert.equal(manualSeeded.matches.find(m=>m.round==='1').player1_seed,1);
        console.log('32-draw seed placement, final group rankings and opposite halves passed');
        console.log('Fixed cross draw, atomic redraw and schedule/score guards passed');
        console.log('Three-way tie and eight-group qualification passed');
      }
      const workbook=xlsx.read(await request('/entries/template/'+event_id));
      const sheet=workbook.Sheets['报名名单'];
      const row=type==='team'?['TestTeam代表队','NameA','00001111','男','TestTeam','']:
        type==='open_doubles'?['组合','NameA','00001111','男','TestTeam','','NameB','00001112','女','TestTeam','','']:
        ['NameA','00001111','男','TestTeam','','1'];
      xlsx.utils.sheet_add_aoa(sheet,[row],{origin:'A2'});
      const buffer=xlsx.write(workbook,{type:'buffer',bookType:'xlsx'});
      const another=(await request('/events',{tournament_id,name:type+' II',event_type:type})).id;
      await request('/entries/import',{event_id:another,xlsx:buffer},400);
      if (type==='team') assert.deepEqual(await request('/teams/by-event/'+another),[]);
      xlsx.utils.sheet_add_aoa(sheet,[row],{origin:'A5'});
      const invalid=xlsx.write(workbook,{type:'buffer',bookType:'xlsx'});
      const validation=await request('/entries/import',{event_id,xlsx:invalid},400);
      assert.match(validation.issues[0],/第 5 行/);
      const preview=await request('/entries/import',{event_id,xlsx:buffer});
      assert.equal(preview.createdCount,1);
      assert.equal(preview.preview,true);
      if (type==='team') assert.equal((await request('/teams/by-event/'+event_id)).length,4);
      else assert.equal((await request('/entries/by-event/'+event_id)).filter(e=>e.display_name==='NameA'||e.display_name==='组合').length,0);
      const imported=await request('/entries/import',{event_id,xlsx:buffer,mode:'commit'});
      assert.equal(imported.createdCount,1);
      const repeated=await request('/entries/import',{event_id,xlsx:buffer,mode:'commit'});
      assert.equal(repeated.skippedCount,1);
      if (type==='mens_singles') {
        const [a,b]=table.matches;
        const base='/schedule/'+tournament_id;
        const oldStage=await makeStage('group');
        db.prepare('UPDATE stages SET draw_version=0,event_id=NULL WHERE id=?').run(oldStage);
        const groupPath='/stages/'+oldStage+'/groups';
        const oldA=(await request(groupPath,{name:'A'})).id;
        const oldB=(await request(groupPath,{name:'B'})).id;
        const playerIds=[1,2,3].map(i=>db.prepare('SELECT id FROM players WHERE name=?').get('P'+(i-1)+'-0').id);
        await request('/stages/groups/'+oldA+'/members',{ids:playerIds.slice(0,2),previous:[]},undefined,'PUT');
        const oldMatch=db.prepare("INSERT INTO matches(stage_id,group_id,round,position,player1_id,player2_id) VALUES(?,?,'group',1,?,?)").run(oldStage,oldA,...playerIds.slice(0,2)).lastInsertRowid;
        await request('/stages/groups/'+oldA+'/members',{ids:playerIds,previous:playerIds.slice(0,2)},undefined,'PUT');
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matches WHERE group_id=?').get(oldA).n,3);
        assert.ok(db.prepare('SELECT id FROM matches WHERE id=?').get(oldMatch));
        await request('/stages/'+oldStage+'/group-order',{ids:[oldB,oldA],previous:[oldA,oldB]},undefined,'PUT');
        assert.deepEqual((await request(groupPath)).map(g=>g.name),['B','A']);
        console.log('Legacy group member and order routes passed');
        const appointment={starts_at:'2027-05-01T08:00',ends_at:'2027-05-01T09:00',venue:'桂园',court:'1号场',referee:'裁判 A',published:false};
        const arrange=(match,data,status)=>request(base+'/'+match.id,data,status,'PUT');
        await arrange(a,appointment);
        assert.equal((await request(base+'/public')).length,0);
        await arrange(b,appointment,409);
        await arrange(b,{...appointment,court:'2号场'},409);
        await arrange(b,{...appointment,venue:'工学部',referee:'裁判 B',published:true});
        assert.equal((await request(base+'/public')).length,1);
        const otherTournament=(await request('/tournaments',{name:'另一项赛事',scoring_config:config})).id;
        const otherPlayer=(await request('/players',{tournament_id:otherTournament,name:'外部选手',gender:'男'})).id;
        const numberedStage=(await request('/stages',{tournament_id:otherTournament,name:'编号测试',type:'group'})).id;
        const insertNumbered=()=>db.prepare("INSERT INTO matches(stage_id,round,position) VALUES(?,'1',1)").run(numberedStage).lastInsertRowid;
        const firstNumbered=insertNumbered();
        const secondNumbered=insertNumbered();
        const numberOf=id=>db.prepare('SELECT match_number FROM matches WHERE id=?').get(id)?.match_number;
        assert.equal(numberOf(firstNumbered),1);
        assert.equal(numberOf(secondNumbered),2);
        db.prepare('DELETE FROM matches WHERE id=?').run(firstNumbered);
        const thirdNumbered=insertNumbered();
        assert.equal(numberOf(secondNumbered),2);
        assert.equal(numberOf(thirdNumbered),3);
        assert.deepEqual((await request('/schedule/'+otherTournament+'/results')).map(m=>m.match_number),[2,3]);
        const localNumbers=db.prepare('SELECT m.match_number FROM matches m JOIN stages s ON s.id=m.stage_id WHERE s.tournament_id=?').all(tournament_id).map(m=>m.match_number);
        assert.equal(new Set(localNumbers).size,localNumbers.length);
        assert.ok(localNumbers.includes(1));
        const backupUrl='/tournaments/'+tournament_id+'/backup';
        const backup=await request(backupUrl);
        assert.equal(backup.tournament.id,tournament_id);
        assert.equal(backup.version,1);
        assert.ok(!Object.hasOwn(backup.tables,'users'));
        assert.ok(!backup.tables.players.some(player=>player.id===otherPlayer));
        assert.ok(backup.tables.matches.some(match=>match.id===oldMatch));
        assert.ok(backup.tables.matches.some(match=>match.id===a.id && match.score_detail===score_detail));
        assert.ok(backup.tables.advancement_logs.length);
        assert.ok(backup.tables.match_schedule.some(row=>row.match_id===a.id && row.published===0));
        assert.ok(backup.tables.match_schedule.some(row=>row.match_id===b.id && row.published===1));
        token=staffToken;
        await request(backupUrl,null,403);
        token='';
        await request(backupUrl,null,401);
        token=adminToken;
        await request('/tournaments/999999/backup',null,404);
        const draftDetail=await request('/matches/'+a.id+'/detail');
        assert.equal(draftDetail.starts_at,null);
        assert.equal(draftDetail.court,null);
        assert.equal(draftDetail.referee_name,null);
        const publishedDetail=await request('/matches/'+b.id+'/detail');
        assert.equal(publishedDetail.starts_at,appointment.starts_at);
        assert.equal(publishedDetail.court,appointment.court);
        assert.equal(publishedDetail.referee_name,'裁判 B');
        assert.equal(publishedDetail.effective_scoring_config.gamesPerSet,4);
        const internalDetail=await request('/matches/'+a.id+'/detail?internal=1');
        assert.equal(internalDetail.venue,appointment.venue);
        assert.equal(internalDetail.referee_name,'裁判 A');
        token='';
        await request('/matches/'+a.id+'/detail?internal=1',null,401);
        token=adminToken;
        const advancement=await request('/matches/'+semi.id+'/detail');
        assert.equal(advancement.round_name,'半决赛');
        assert.equal(advancement.next_match.id,final.id);
        assert.equal(advancement.next_match.round_name,'决赛');
        const adminResults=await request(base+'/results');
        const groupResult=adminResults.find(m=>m.id===a.id);
        assert.equal(groupResult.stage_id,group);
        assert.equal(groupResult.group_id,a.group_id);
        assert.equal(groupResult.group_order,a.group_id);
        assert.equal(groupResult.stage_type,'group');
        assert.equal(groupResult.score_detail,score_detail);
        assert.equal(groupResult.qualification_locked,1);
        assert.equal(groupResult.starts_at,appointment.starts_at);
        assert.equal(adminResults.find(m=>m.id===oldMatch).draw_version,0);
        assert.ok(adminResults.find(m=>m.id===oldMatch).effective_scoring_config);
        token=staffToken;
        const staffResults=await request(base+'/results');
        assert.equal(staffResults.find(m=>m.id===a.id).starts_at,null);
        assert.equal(staffResults.find(m=>m.id===a.id).referee,null);
        assert.equal(staffResults.find(m=>m.id===b.id).starts_at,appointment.starts_at);
        token='';
        await request(base+'/results',null,401);
        token=adminToken;

        const samePlayer=(await view(knockout)).matches.find(m=>m.round==='1');
        await arrange(samePlayer,{...appointment,venue:'信息学部',referee:'裁判 C'},409);
        await request(base+'/'+a.id,undefined,undefined,'DELETE');
        assert.equal((await request(base)).find(m=>m.id===a.id).starts_at,null);
        console.log('Draft visibility and scheduling conflicts passed');
      }
      console.log(type+' passed');
    }
  }
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(temp,{recursive:true,force:true}));
