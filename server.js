const express = require('express');
const session = require('express-session');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const helmet = require('helmet');
const path = require('path');
const { Store } = session;

const app = express();
const PORT = process.env.PORT || 3000;
const dbPath = process.env.DB_PATH || path.join(__dirname, 'workforce.sqlite');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expired INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_expired_idx ON sessions(expired);
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'employee',
 department TEXT DEFAULT 'Не указан',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS directory_employees (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL UNIQUE,
 email TEXT,
 department TEXT NOT NULL DEFAULT 'Не указан',
 role TEXT NOT NULL DEFAULT 'Сотрудник',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT OR IGNORE INTO directory_employees(name, department, role)
VALUES ('Филипчик Данил', 'Не указан', 'Сотрудник');
-- Назначение основателя по подтверждённому имени профиля.
UPDATE users SET role='founder' WHERE name='1awuer11';
CREATE TABLE IF NOT EXISTS user_activity (
 user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 login_count INTEGER NOT NULL DEFAULT 0,
 visit_count INTEGER NOT NULL DEFAULT 0,
 last_login_at TEXT,
 last_visit_at TEXT
);
CREATE TABLE IF NOT EXISTS site_leads (id INTEGER PRIMARY KEY AUTOINCREMENT, business TEXT NOT NULL, contact TEXT NOT NULL, service TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Новая', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS listings (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
 title TEXT NOT NULL,
 description TEXT NOT NULL,
 price REAL NOT NULL DEFAULT 0,
 category TEXT NOT NULL,
 image_url TEXT,
 location TEXT NOT NULL DEFAULT 'Минск',
 status TEXT NOT NULL DEFAULT 'active',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS announcements (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 title TEXT NOT NULL,
 body TEXT NOT NULL,
 author_id INTEGER REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS requests (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id),
 title TEXT NOT NULL,
 body TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'Новая',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 sender_id INTEGER NOT NULL REFERENCES users(id),
 body TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);

class SqliteSessionStore extends Store {
 constructor(database) {
  super();
  this.db = database;
  this.getStmt = database.prepare('SELECT sess, expired FROM sessions WHERE sid=?');
  this.setStmt = database.prepare('INSERT INTO sessions(sid,sess,expired) VALUES(?,?,?) ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess, expired=excluded.expired');
  this.destroyStmt = database.prepare('DELETE FROM sessions WHERE sid=?');
  this.touchStmt = database.prepare('UPDATE sessions SET expired=? WHERE sid=?');
  this.cleanup = database.prepare('DELETE FROM sessions WHERE expired<=?');
 }
 get(sid, cb) {
  try {
   const row = this.getStmt.get(sid);
   if (!row) return cb(null, null);
   if (row.expired <= Date.now()) { this.destroyStmt.run(sid); return cb(null, null); }
   cb(null, JSON.parse(row.sess));
  } catch (e) { cb(e); }
 }
 set(sid, sess, cb) {
  try {
   const expires = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 86400000;
   this.setStmt.run(sid, JSON.stringify(sess), expires);
   this.cleanup.run(Date.now());
   if (cb) cb(null);
  } catch (e) { if (cb) cb(e); }
 }
 destroy(sid, cb) {
  try { this.destroyStmt.run(sid); if (cb) cb(null); } catch (e) { if (cb) cb(e); }
 }
 touch(sid, sess, cb) {
  try {
   const expires = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 86400000;
   this.touchStmt.run(expires, sid);
   if (cb) cb(null);
  } catch (e) { if (cb) cb(e); }
 }
}
const demoListings = [
 ['Настольная лампа','Лаконичная лампа для рабочего стола. Хорошее состояние.',35,'Дом и сад','https://images.unsplash.com/photo-1507473885765-e6ed057f782c?auto=format&fit=crop&w=900&q=80','Минск'],
 ['Городской велосипед','Удобный велосипед для прогулок по городу.',280,'Хобби и спорт','https://images.unsplash.com/photo-1485965120184-e220f721d03e?auto=format&fit=crop&w=900&q=80','Минск'],
 ['Рабочий стол','Просторный письменный стол для дома или офиса.',190,'Дом и сад','https://images.unsplash.com/photo-1499933374294-4584851497cc?auto=format&fit=crop&w=900&q=80','Минск'],
 ['Беспроводные наушники','Наушники для музыки, учёбы и звонков.',95,'Электроника','https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=900&q=80','Минск']
];
const seedListing = db.prepare("INSERT INTO listings(user_id,title,description,price,category,image_url,location) SELECT NULL,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM listings WHERE title=?)");
for (const item of demoListings) seedListing.run(item[0],item[1],item[2],item[3],item[4],item[5],item[0]);

const sessionStore = new SqliteSessionStore(db);

app.disable('x-powered-by');
// Railway terminates HTTPS at its proxy; trust the proxy so secure session cookies are issued.
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '30kb' }));
app.use(express.urlencoded({ extended: false, limit: '30kb' }));
app.use(session({
 secret: process.env.SESSION_SECRET || 'development-only-change-this-secret',
 resave: false,
 saveUninitialized: false,
 rolling: true,
 store: sessionStore,
 cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 1000 * 60 * 60 * 24 * 30 }
}));
app.use(express.static(path.join(__dirname, 'public')));

const emailOk = v => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 160;
const clean = v => String(v || '').trim();
const currentUser = req => req.session.user || null;
function auth(req, res, next) {
 if (!currentUser(req)) return res.status(401).json({ error: 'Сначала войдите в систему' });
 next();
}
function admin(req, res, next) {
 if (!currentUser(req) || !['admin','founder'].includes(currentUser(req).role)) return res.status(403).json({ error: 'Недостаточно прав' });
 next();
}
function founderOnly(req, res, next) {
 const u=currentUser(req);
 if (!u) return res.status(401).json({ error: 'Войдите в аккаунт основателя' });
 const fresh=db.prepare('SELECT id,name,role FROM users WHERE id=?').get(u.id);
 if (!fresh || fresh.role !== 'founder') return res.status(403).json({ error: 'Этот раздел доступен только основателю WORKFORCE' });
 req.session.user={...u,role:fresh.role,name:fresh.name};
 next();
}

app.get('/api/me', (req, res) => {
 const u=currentUser(req);
 if (u) {
  const fresh=db.prepare('SELECT id,name,email,role,department FROM users WHERE id=?').get(u.id);
  if (fresh) req.session.user=fresh;
 }
 res.json({ user: currentUser(req) });
});
app.post('/api/register', async (req, res) => {
 const name = clean(req.body.name), email = clean(req.body.email).toLowerCase(), password = String(req.body.password || '');
 if (name.length < 2 || name.length > 80 || !emailOk(email) || password.length < 10 || password.length > 100)
  return res.status(400).json({ error: 'Укажите имя, корректную почту и пароль длиной от 10 символов' });
 try {
  const hash = await bcrypt.hash(password, 12);
  const info = db.prepare('INSERT INTO users(name,email,password_hash) VALUES(?,?,?)').run(name,email,hash);
  req.session.user = { id: Number(info.lastInsertRowid), name, email, role: 'employee', department: 'Не указан' };
  db.prepare("INSERT INTO user_activity(user_id,login_count,last_login_at) VALUES(?,1,CURRENT_TIMESTAMP) ON CONFLICT(user_id) DO UPDATE SET login_count=login_count+1,last_login_at=CURRENT_TIMESTAMP").run(req.session.user.id);
  res.json({ user: req.session.user });
 } catch (e) { res.status(409).json({ error: 'Этот адрес почты уже зарегистрирован' }); }
});
app.post('/api/login', async (req, res) => {
 const email = clean(req.body.email).toLowerCase(), password = String(req.body.password || '');
 const user = db.prepare('SELECT * FROM users WHERE email=?').get(email);
 if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: 'Неверная почта или пароль' });
 req.session.user = { id:user.id, name:user.name, email:user.email, role:user.role, department:user.department };
 db.prepare("INSERT INTO user_activity(user_id,login_count,last_login_at) VALUES(?,1,CURRENT_TIMESTAMP) ON CONFLICT(user_id) DO UPDATE SET login_count=login_count+1,last_login_at=CURRENT_TIMESTAMP").run(user.id);
 res.json({ user:req.session.user });
});
app.post('/api/visit', auth, (req,res) => {
 db.prepare("INSERT INTO user_activity(user_id,visit_count,last_visit_at) VALUES(?,1,CURRENT_TIMESTAMP) ON CONFLICT(user_id) DO UPDATE SET visit_count=visit_count+1,last_visit_at=CURRENT_TIMESTAMP").run(currentUser(req).id);
 res.json({ok:true});
});
app.post('/api/logout', (req,res) => req.session.destroy(() => res.json({ ok:true })));

const listingCategories = ['Электроника','Дом и сад','Одежда и обувь','Детское','Хобби и спорт','Услуги','Работа','Транспорт'];
const blockedListingText = /оруж|пистолет|винтов|боеприп|патрон|гранат|взрывчат|взрывное|алкогол|сигарет|табак|вейп|никотин|марихуан|каннабис|наркот|порно|эротическ|казино|ставк/i;

app.get('/api/listings', (req,res) => {
 const rows=db.prepare("SELECT l.id,l.title,l.description,l.price,l.category,l.image_url,l.location,l.created_at,l.user_id,COALESCE(u.name,'Команда WORKFORCE') seller_name FROM listings l LEFT JOIN users u ON u.id=l.user_id WHERE l.status='active' ORDER BY l.id DESC LIMIT 100").all();
 res.json({listings:rows,categories:listingCategories});
});
app.post('/api/listings', auth, (req,res) => {
 const title=clean(req.body.title), description=clean(req.body.description), category=clean(req.body.category), location=clean(req.body.location||'Минск'), imageUrl=clean(req.body.image_url||'');
 const price=Number(req.body.price);
 if(title.length<4||title.length>100||description.length<10||description.length>1500||!listingCategories.includes(category)||!Number.isFinite(price)||price<0||price>100000000||location.length>100) return res.status(400).json({error:'Проверьте название, описание, категорию, цену и город объявления'});
 if(blockedListingText.test(title+' '+description)) return res.status(400).json({error:'Эта категория товаров или услуг не поддерживается площадкой'});
 if(imageUrl && (!/^https:\/\//i.test(imageUrl)||imageUrl.length>1000)) return res.status(400).json({error:'Ссылка на фото должна начинаться с https://'});
 const info=db.prepare('INSERT INTO listings(user_id,title,description,price,category,image_url,location) VALUES(?,?,?,?,?,?,?)').run(currentUser(req).id,title,description,price,category,imageUrl||null,location||'Минск');
 res.json({ok:true,id:Number(info.lastInsertRowid)});
});
app.get('/api/my-listings', auth, (req,res) => {
 const rows=db.prepare("SELECT id,title,description,price,category,image_url,location,status,created_at FROM listings WHERE user_id=? ORDER BY id DESC LIMIT 100").all(currentUser(req).id);
 res.json({listings:rows});
});

app.get('/api/dashboard', auth, (req,res) => {
 const user = currentUser(req);
 res.json({
  user,
  stats: {
   employees: db.prepare('SELECT COUNT(*) n FROM users').get().n,
   requests: db.prepare("SELECT COUNT(*) n FROM requests WHERE status='Новая'").get().n,
   announcements: db.prepare('SELECT COUNT(*) n FROM announcements').get().n
  },
  announcements: db.prepare('SELECT a.id,a.title,a.body,a.created_at,u.name author FROM announcements a LEFT JOIN users u ON u.id=a.author_id ORDER BY a.id DESC LIMIT 8').all(),
  requests: db.prepare('SELECT id,title,status,created_at FROM requests WHERE user_id=? ORDER BY id DESC LIMIT 8').all(user.id)
 });
});
app.get('/api/employees', auth, (req,res) => {
 const rows = db.prepare(`
  SELECT id,name,department,role FROM users
  UNION ALL
  SELECT id,name,department,role FROM directory_employees
  ORDER BY name LIMIT 200
 `).all();
 res.json({ employees: rows });
});
app.post('/api/requests', auth, (req,res) => {
 const title=clean(req.body.title), body=clean(req.body.body);
 if(title.length<3 || title.length>120 || body.length<3 || body.length>2000) return res.status(400).json({error:'Проверьте тему и текст заявки'});
 const info=db.prepare('INSERT INTO requests(user_id,title,body) VALUES(?,?,?)').run(currentUser(req).id,title,body);
 res.json({ok:true,id:Number(info.lastInsertRowid)});
});
app.get('/api/requests', auth, (req,res) => {
 const u=currentUser(req);
 const rows=['admin','founder'].includes(u.role)
  ? db.prepare('SELECT r.*,u.name user_name FROM requests r JOIN users u ON u.id=r.user_id ORDER BY r.id DESC LIMIT 100').all()
  : db.prepare('SELECT * FROM requests WHERE user_id=? ORDER BY id DESC LIMIT 100').all(u.id);
 res.json({requests:rows});
});
app.get('/api/messages', auth, (req,res) => res.json({messages:db.prepare('SELECT m.id,m.body,m.created_at,u.name sender FROM messages m JOIN users u ON u.id=m.sender_id ORDER BY m.id DESC LIMIT 50').all().reverse()}));
app.post('/api/messages', auth, (req,res) => {
 const body=clean(req.body.body);
 if(!body || body.length>1000) return res.status(400).json({error:'Сообщение должно содержать до 1000 символов'});
 db.prepare('INSERT INTO messages(sender_id,body) VALUES(?,?)').run(currentUser(req).id,body);
 res.json({ok:true});
});
app.post('/api/announcements', auth, admin, (req,res) => {
 const title=clean(req.body.title), body=clean(req.body.body);
 if(title.length<3 || title.length>120 || body.length<3 || body.length>3000) return res.status(400).json({error:'Проверьте заголовок и текст'});
 db.prepare('INSERT INTO announcements(title,body,author_id) VALUES(?,?,?)').run(title,body,currentUser(req).id);
 res.json({ok:true});
});
app.patch('/api/requests/:id', auth, admin, (req,res) => {
 const status=clean(req.body.status);
 if(!['Новая','В работе','Выполнена','Отклонена'].includes(status)) return res.status(400).json({error:'Недопустимый статус'});
 db.prepare('UPDATE requests SET status=? WHERE id=?').run(status,Number(req.params.id));
 res.json({ok:true});
});
app.get('/api/admin', auth, admin, (req,res) => res.json({
 users:db.prepare('SELECT id,name,role,department,created_at FROM users ORDER BY id DESC LIMIT 200').all(),
 activity:db.prepare("SELECT u.id,u.name,COALESCE(a.login_count,0) login_count,COALESCE(a.visit_count,0) visit_count,a.last_login_at,a.last_visit_at FROM users u LEFT JOIN user_activity a ON a.user_id=u.id ORDER BY COALESCE(a.last_visit_at,a.last_login_at,u.created_at) DESC LIMIT 200").all(),
 requests:db.prepare('SELECT r.*,u.name user_name FROM requests r JOIN users u ON u.id=r.user_id ORDER BY r.id DESC LIMIT 100').all()
}));


app.post('/api/site-leads', (req,res) => {
 const business=clean(req.body.business), contact=clean(req.body.contact), service=clean(req.body.service), details=clean(req.body.details);
 if(business.length<2||business.length>100||contact.length<4||contact.length>160||service.length<2||service.length>80||details.length>1200)
  return res.status(400).json({error:'Проверьте название компании, контакт и тип сайта'});
 if(req.body.website) return res.status(400).json({error:'Не удалось отправить заявку'});
 const info=db.prepare('INSERT INTO site_leads(business,contact,service,details) VALUES(?,?,?,?)').run(business,contact,service,details);
 res.status(201).json({ok:true,id:Number(info.lastInsertRowid),message:'Заявка отправлена. Мы свяжемся с вами после проверки.'});
});
app.get('/api/site-leads', auth, admin, (req,res) => {
 res.json({leads:db.prepare('SELECT id,business,contact,service,details,status,created_at FROM site_leads ORDER BY id DESC LIMIT 100').all()});
});

app.get('/api/founder/me', auth, founderOnly, (req,res) => {
 res.json({user:{name:currentUser(req).name,role:'founder'}});
});
app.get('/api/founder/leads', auth, founderOnly, (req,res) => {
 res.json({leads:db.prepare('SELECT id,business,contact,service,details,status,created_at FROM site_leads ORDER BY id DESC LIMIT 200').all()});
});


const aiBuildWindows = new Map();
app.post('/api/ai-builder', async (req, res) => {
 const now=Date.now(), ip=String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
 const windowStart=aiBuildWindows.get(ip);
 if(windowStart && now-windowStart.started<60000 && windowStart.count>=4) return res.status(429).json({error:'Слишком много запросов. Попробуйте через минуту.'});
 if(!windowStart || now-windowStart.started>=60000) aiBuildWindows.set(ip,{started:now,count:1});
 else windowStart.count++;
 const business=clean(req.body.business), description=clean(req.body.description), kind=clean(req.body.kind), style=clean(req.body.style), city=clean(req.body.city), contact=clean(req.body.contact);
 const allowedKinds=['business','portfolio','cafe','shop','event','personal'];
 const allowedStyles=['modern','minimal','bold','elegant'];
 const sections=Array.isArray(req.body.sections)?req.body.sections.filter(x=>['services','about','benefits','contacts'].includes(x)):[];
 if(business.length<2||business.length>70||description.length<15||description.length>700||!allowedKinds.includes(kind)||!allowedStyles.includes(style)||city.length>70||contact.length>100) return res.status(400).json({error:'Проверьте описание и параметры сайта.'});
 if(!process.env.OPENAI_API_KEY) return res.status(503).json({error:'ИИ пока не подключён: на сервере не задан секрет OPENAI_API_KEY. Пока можно пользоваться обычным конструктором.'});
 try {
  const prompt = [
   'Создай полноценный, оригинальный, современный одностраничный сайт на русском языке по заданию пользователя.',
   'Верни только полный HTML-документ, начиная с <!doctype html>. Весь CSS помести внутрь одного style. Не добавляй Markdown-ограждения.',
   'Требования: адаптивный дизайн для телефона и компьютера; продуманная визуальная иерархия; выразительная типографика; качественная сетка; понятная навигация; работающие якорные ссылки; карточки и CTA; аккуратные состояния наведения.',
   'Не используй JavaScript, script-теги, inline-обработчики, внешние библиотеки, внешние шрифты, изображения и сетевые запросы. Не выдумывай факты, отзывы, адреса, цены, награды и контакты. Если информации нет, используй нейтральный заполнитель или не показывай её.',
   'Не вставляй опасные формы сбора паролей, платёжных данных или чувствительной информации. Для контактов используй только предоставленную пользователем строку.',
   'Не добавляй комментарии до или после HTML. HTML должен быть самодостаточным и безопасным для предпросмотра в изолированном iframe.',
   '',
   'Название: '+business,
   'Описание: '+description,
   'Тип сайта: '+kind,
   'Визуальный стиль: '+style,
   'Город: '+(city||'не указан'),
   'Контакт/ссылка: '+(contact||'не указан'),
   'Разделы: '+sections.join(', '),
   'Сделай дизайн не шаблонным: придумай подходящий именно этому проекту макет, тексты и визуальные детали.'
  ].join('\n');
  const response=await fetch('https://api.openai.com/v1/responses',{
   method:'POST',
   headers:{'Authorization':'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},
   body:JSON.stringify({model:process.env.OPENAI_MODEL||'gpt-6-luna',input:prompt,max_output_tokens:7000})
  });
  const result=await response.json();
  if(!response.ok){console.error('AI builder API error',response.status,result.error?.type||'unknown');return res.status(502).json({error:'Сервис ИИ временно не смог создать сайт. Попробуйте ещё раз позже.'});}
  const html=result.output_text || (result.output||[]).flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text).join('\n');
  if(typeof html!=='string'||!/^\s*<!doctype html/i.test(html)||html.length>50000||/<script\b|\son[a-z]+\s*=|<iframe\b/i.test(html)) return res.status(502).json({error:'ИИ вернул неподходящий формат. Попробуйте уточнить описание.'});
  res.json({html,engine:'openai'});
 } catch(error) {
  console.error('AI builder request failed',error.message);
  res.status(502).json({error:'Не удалось связаться с ИИ. Попробуйте позже.'});
 }
});

app.get('*', (req,res) => res.sendFile(path.join(__dirname,'public','index.html')));
app.listen(PORT,'0.0.0.0',()=>console.log('WORKFORCE 3.0 listening on '+PORT));