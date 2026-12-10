// Receives "Report this answer" clicks. Reports show up in Vercel > your project > Logs.
module.exports = (req, res) => {
  if(req.method !== 'POST'){ res.statusCode = 405; return res.end(); }
  let b = req.body;
  if(typeof b === 'string'){ try{ b = JSON.parse(b); }catch(e){ b = {}; } }
  b = b || {};
  console.log('REPORTED ANSWER', JSON.stringify({question: String(b.question || '').slice(0, 1000), answer: String(b.answer || '').slice(0, 3000), at: new Date().toISOString()}));
  res.setHeader('Content-Type', 'application/json');
  res.end('{"ok":true}');
};
