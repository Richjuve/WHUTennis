const router=require('express').Router();
const jwt=require('jsonwebtoken');
const stats=require('../utils/statistics');
router.use((req,res,next)=>{
  req.includeHidden=false;
  try {req.includeHidden=!!jwt.verify(req.headers.authorization?.split(' ')[1],require('../utils/sessionSecret'));}catch{}
  next();
});
router.get('/matches/:id/h2h',(req,res)=>{const value=stats.h2h(req.params.id,req.includeHidden);if(!value)return res.sendStatus(404);res.json(value);});
router.get('/tournaments/:id',(req,res)=>{const value=stats.tournamentStats(req.params.id,req.query.event_id,req.includeHidden);if(!value)return res.sendStatus(404);res.json(value);});
module.exports=router;
