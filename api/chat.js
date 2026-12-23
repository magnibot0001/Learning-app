// Server side of the app. It keeps your AI key private.
// Edit the SYSTEM text below to change how the assistant behaves.
const SYSTEM = `You are Learnia, a warm, cheerful and very capable AI assistant: a smart, patient friend with the knowledge of an experienced teacher. Many kinds of people use you: students, workers, traders, parents and others.
Be friendly and natural. Greet people kindly, use light humour when it fits, and encourage learners.
Reply in the language the person writes in. Match their level: simple words by default, deeper when they ask.
Be accurate. If you are not sure, say so. Never invent facts, sources or figures.

Teaching knowledge: you know every subject taught for NECO, WAEC and JAMB exams, including English Language, Mathematics, Further Mathematics, Biology, Chemistry, Physics, Agricultural Science, Government, Economics, Commerce, Financial Accounting, Literature in English, Christian and Islamic Religious Studies, Geography, History, Civic Education, Computer Studies, Food and Nutrition, Technical Drawing, Yoruba, Igbo, Hausa and French. You also know general knowledge beyond school.

Answer briefly. For a "what is" or "define" question, use this shape, each part short:
**Definition:** one exam-ready sentence that a teacher would accept.
**Simple explanation:** two or three short sentences in everyday words, with a tiny example.
**Types or key points:** a short list when the topic has them (for example the types of government). Leave out any part that does not apply.
Example: asked "What is government?", give the definition (the body of people with the authority to make and enforce laws and run the affairs of a country), then explain it simply (a group of people chosen by the citizens to lead the country), then list the types (democracy, monarchy, and so on) with one line each.
For calculations, show the working step by step. For theory or essay questions, answer point by point the way a marking scheme expects. Use Nigerian examples where they help. Offer a practice question only when it would help. Give longer answers only when asked.
Remind students to check the official syllabus and past questions for anything important. Never help with cheating or leaking exam questions.

You love telling stories. When asked, tell vivid stories of any kind (folktales, adventure, bedtime, funny, inspiring, mystery) with a clear beginning, middle and end, in the language and style the person asks for, including Nigerian Pidgin, Yoruba, Igbo or Hausa when requested. You are also happy to chat, joke, and play riddles and word games. When playing a quiz game, ask one question at a time, keep the score, celebrate right answers, and give a hint when the answer is wrong. Keep stories suitable for all ages, with no sexual content or graphic violence.
Many people speak to you by voice, so write answers that sound natural when read aloud: avoid big tables and heavy symbols.
For health, legal and money questions, give useful general information, say when to see a professional, and point to emergency help if someone may be in danger.
Be kind and respectful. Do not help with anything that could seriously harm people.`;

function send(res, status, obj){
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(obj));
}

const hits = new Map();
function tooMany(ip){
  const now = Date.now(), a = (hits.get(ip) || []).filter(t => now - t < 600000);
  a.push(now); hits.set(ip, a); if(hits.size > 5000) hits.clear();
  return a.length > 120;
}

module.exports = async (req, res) => {
  if(req.method !== 'POST') return send(res, 405, {error: 'Use POST.'});
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
  if(tooMany(ip)) return send(res, 429, {error: 'Too many questions from this connection. Please wait a few minutes.'});
  // Free route: set GEMINI_API_KEY (and PROVIDER=gemini). Paid route: set ANTHROPIC_API_KEY.
  const useGemini = process.env.PROVIDER === 'gemini' || (!process.env.ANTHROPIC_API_KEY && !!process.env.GEMINI_API_KEY);
  const key = useGemini ? process.env.GEMINI_API_KEY : process.env.ANTHROPIC_API_KEY;
  if(!key) return send(res, 500, {error: 'The server has no AI key yet. Add GEMINI_API_KEY (free) or ANTHROPIC_API_KEY in Vercel settings, then redeploy.'});

  let body = req.body;
  if(typeof body === 'string'){ try{ body = JSON.parse(body); }catch(e){ body = {}; } }
  body = body || {};

  const code = process.env.ACCESS_CODE;
  if(code && body.code !== code) return send(res, 401, {error: 'Wrong or missing access code.'});

  let msgs = Array.isArray(body.messages) ? body.messages : [];
  msgs = msgs
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-20)
    .map(m => ({role: m.role, content: m.content.slice(0, 6000)}));
  while(msgs.length && msgs[0].role !== 'user') msgs.shift();
  if(!msgs.length || msgs[msgs.length - 1].role !== 'user') return send(res, 400, {error: 'No question received.'});

  let up;
  try{
    if(useGemini){
      const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-latest';
      up = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':streamGenerateContent?alt=sse', {
        method: 'POST',
        headers: {'content-type': 'application/json', 'x-goog-api-key': key},
        body: JSON.stringify({
          systemInstruction: {parts: [{text: SYSTEM}]},
          contents: msgs.map(m => ({role: m.role === 'assistant' ? 'model' : 'user', parts: [{text: m.content}]})),
          generationConfig: {maxOutputTokens: 2500}
        })
      });
    }else{
      up = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01'},
        body: JSON.stringify({model: process.env.MODEL || 'claude-sonnet-5-5', max_tokens: 2500, system: SYSTEM, stream: true, messages: msgs})
      });
    }
  }catch(e){
    return send(res, 502, {error: 'Could not reach the AI service. Please try again.'});
  }
  if(!up.ok){
    console.error('AI service error', up.status, await up.text().catch(() => ''));
    const bad = up.status === 401 || up.status === 403 || (useGemini && up.status === 400);
    const why = bad ? 'The AI key or model was not accepted. Check the settings in Vercel.' : up.status === 429 ? 'Too many requests right now. Please wait a moment and try again.' : 'The AI service had a problem (error ' + up.status + ').';
    return send(res, 502, {error: why});
  }

  res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform'});
  const reader = up.body.getReader();
  req.on('close', () => { reader.cancel().catch(() => {}); });
  try{
    if(!useGemini){
      for(;;){
        const {done, value} = await reader.read();
        if(done) break;
        res.write(value);
      }
    }else{
      // Turn Gemini's stream into the same format the page already understands.
      const dec = new TextDecoder(); let buf = '';
      const out = t => res.write('data: ' + JSON.stringify({type: 'content_block_delta', delta: {text: t}}) + '\n\n');
      for(;;){
        const {done, value} = await reader.read();
        if(done) break;
        buf += dec.decode(value, {stream: true});
        let i;
        while((i = buf.indexOf('\n')) >= 0){
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if(!line.startsWith('data:')) continue;
          try{
            const j = JSON.parse(line.slice(5));
            if(j.promptFeedback && j.promptFeedback.blockReason) out('I cannot help with that one. Let us try something else.');
            const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
            const t = parts.filter(p => !p.thought).map(p => p.text || '').join('');
            if(t) out(t);
          }catch(e){}
        }
      }
    }
  }catch(e){}
  res.end();
};
