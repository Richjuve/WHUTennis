const jwt = require('jsonwebtoken');
const SECRET = require('../utils/sessionSecret');

function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: '未登录' });
  try {
    const decoded = jwt.verify(token, SECRET);
    req.user = decoded;
    require('./requestContext').run({userId:decoded.id}, next);
  } catch (err) {
    res.status(401).json({ error: '登录过期' });
  }
}

module.exports = auth;