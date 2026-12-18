const {randomBytes}=require('crypto');
const fs=require('fs');
const path=require('path');

function loadSecret() {
  if(process.env.TENNIS_SESSION_SECRET)return process.env.TENNIS_SESSION_SECRET;
  const database=process.env.TENNIS_DATABASE_PATH || path.join(__dirname,'../database.db');
  const filename=database+'.session-key';
  try {
    return fs.readFileSync(filename,'utf8').trim();
  } catch(error) {
    if(error.code!=='ENOENT')throw error;
  }
  const secret=randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(filename,secret,{mode:0o600,flag:'wx'});
    return secret;
  } catch(error) {
    if(error.code!=='EEXIST')throw error;
    return fs.readFileSync(filename,'utf8').trim();
  }
}

module.exports=loadSecret();
