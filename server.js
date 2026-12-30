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

app.get('*', (req,res) => res.sendFile(path.join(__dirname,'public','index.html')));
app.listen(PORT,'0.0.0.0',()=>console.log('WORKFORCE 3.0 listening on '+PORT));