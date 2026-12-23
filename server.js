const express = require("express");
const http = require("http");
const { WebSocketServer } = require("ws");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const PORT = process.env.PORT || 10000;
app.use(express.static("public"));
app.get("/health", (_, res) => res.json({ ok: true, game: "Зелёный дурак" }));

const rooms = new Map();
const suits = ["♠", "♥", "♦", "♣"];
const ranks36 = ["6","7","8","9","10","J","Q","K","A"];
const ranks54 = ["2","3","4","5", ...ranks36];
const uid = () => crypto.randomBytes(8).toString("hex");
const shuffle = a => { for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; };
const send = (ws, data) => { if(ws && ws.readyState===1) ws.send(JSON.stringify(data)); };
const roomCode = () => Math.random().toString(36).slice(2,7).toUpperCase();

function publicRoom(r) {
  return { code:r.code, name:r.name, players:r.players.length, max:r.max, status:r.started?"Игра идёт":"Ожидание", mode:r.mode, deck:r.deckSize, locked:!!r.password };
}
function snapshot(r, viewer) {
  const me=r.players.find(p=>p.id===viewer);
  return {
    type:"state", room:publicRoom(r), owner:r.owner, started:r.started,
    players:r.players.map((p,i)=>({id:p.id,name:p.name,handCount:p.hand.length,ready:p.ready,online:!!p.ws,seat:i})),
    you:me?{id:me.id,hand:me.hand}:null,
    table:r.table.map(x=>({attack:x.attack,defense:x.defense,by:x.by,cheat:!!x.cheat})),
    trump:r.trump, deckCount:r.deck.length, discardCount:r.discard.length,
    attacker:r.players[r.attacker]?.id, defender:r.players[r.defender]?.id,
    turn:r.players[r.turn]?.id, phase:r.phase, cheatMode:r.cheatMode,
    lastCheat:r.lastCheat?{player:r.lastCheat.player,card:r.lastCheat.card,tableIndex:r.lastCheat.tableIndex}:null,
    message:r.message, winner:r.winner
  };
}
function broadcast(r) { for(const p of r.players) send(p.ws,snapshot(r,p.id)); }
function tell(p, text) { send(p.ws,{type:"notice",text}); }
function makeDeck(size) {
  const ranks=size===54?ranks54:ranks36;
  const d=[]; for(const s of suits) for(const v of ranks) d.push({id:s+v,suit:s,rank:v});
  if(size===54){d.push({id:"JOKER-1",suit:"★",rank:"Joker"},{id:"JOKER-2",suit:"★",rank:"Joker"});}
  return shuffle(d);
}
function rankValue(c) { return c.rank==="Joker"?99:ranks54.indexOf(c.rank); }
function beats(a,d,trump) {
  if(d.rank==="Joker") return true;
  if(a.rank==="Joker") return false;
  if(d.suit===a.suit) return rankValue(d)>rankValue(a);
  return d.suit===trump && a.suit!==trump;
}
function startGame(r) {
  if(r.players.length<2) return false;
  r.deck=makeDeck(r.deckSize); r.discard=[]; r.table=[];
  r.trump=(r.deck.find(c=>c.suit!=="★")||r.deck[r.deck.length-1]).suit;
  for(const p of r.players) p.hand=[];
  for(let n=0;n<6;n++) for(const p of r.players) if(r.deck.length) p.hand.push(r.deck.pop());
  let low=Infinity, idx=0;
  r.players.forEach((p,i)=>p.hand.forEach(c=>{if(c.suit===r.trump&&rankValue(c)<low){low=rankValue(c);idx=i;}}));
  r.attacker=idx; r.defender=(idx+1)%r.players.length; r.turn=r.attacker;
  r.phase="attack"; r.started=true; r.winner=null; r.lastCheat=null; r.message="Игра началась!";
  return true;
}
function refill(r) {
  const order=[]; for(let k=0;k<r.players.length;k++) order.push((r.attacker+k)%r.players.length);
  for(const i of order) while(r.players[i].hand.length<6 && r.deck.length) r.players[i].hand.push(r.deck.pop());
}
function nextRound(r, taken) {
  const oldDef=r.defender;
  if(taken){ const p=r.players[oldDef]; for(const x of r.table){p.hand.push(x.attack);if(x.defense)p.hand.push(x.defense);} }
  else for(const x of r.table){r.discard.push(x.attack);if(x.defense)r.discard.push(x.defense);}
  r.table=[]; r.lastCheat=null;
  if(!r.deck.length && r.players.some(p=>p.hand.length===0)){const w=r.players.find(p=>p.hand.length===0);r.winner=w.id;r.message=w.name+" победил!";r.started=false;return;}
  refill(r);
  if(taken){r.attacker=(oldDef+1)%r.players.length;} else {r.attacker=oldDef;}
  r.defender=(r.attacker+1)%r.players.length; r.turn=r.attacker; r.phase="attack";
  if(!r.deck.length && r.players.filter(p=>p.hand.length).length===1){const w=r.players.find(p=>p.hand.length);r.winner=w.id;r.message=w.name+" победил!";r.started=false;return;}
  r.message=taken?"Защищающийся взял карты":"Отбились! Следующий раунд";
}
function action(r,p,msg) {
  const i=r.players.indexOf(p);
  if(msg.action==="ready"){p.ready=!!msg.value;return;}
  if(msg.action==="start"){
    if(p.id!==r.owner) return tell(p,"Начать игру может создатель комнаты.");
    if(r.started) return;
    if(!startGame(r)) return tell(p,"Нужно минимум два игрока.");
    return;
  }
  if(msg.action==="leave"){removePlayer(r,p);return;}
  if(!r.started) return tell(p,"Игра ещё не началась.");
  if(r.turn!==i && !(msg.action==="play" && r.phase==="attack" && i!==r.defender)) return tell(p,"Сейчас ход другого игрока.");
  if(msg.action==="play"){
    if(r.phase!=="attack" || i===r.defender) return tell(p,"Сейчас нельзя подкидывать.");
    const c=p.hand.find(x=>x.id===msg.cardId); if(!c)return tell(p,"Этой карты нет в руке.");
    if(r.table.length && !r.table.some(x=>x.attack.rank===c.rank || (x.defense&&x.defense.rank===c.rank))) return tell(p,"Можно подкинуть только карту совпадающего достоинства.");
    if(r.table.length>=r.players[r.defender].hand.length) return tell(p,"Больше подкидывать нельзя.");
    p.hand=p.hand.filter(x=>x.id!==c.id); r.table.push({attack:c,defense:null,by:p.id,cheat:false});
    r.turn=r.defender; r.phase="defend"; r.message=p.name+" подкинул карту";
  } else if(msg.action==="beat"){
    if(r.phase!=="defend" || i!==r.defender) return tell(p,"Сейчас нельзя отбиваться.");
    const c=p.hand.find(x=>x.id===msg.cardId); if(!c)return tell(p,"Этой карты нет в руке.");
    const t=r.table[Number(msg.index)]; if(!t||t.defense)return tell(p,"Эту карту уже побили.");
    if(!beats(t.attack,c,r.trump))return tell(p,"Эта карта не бьёт атакующую.");
    p.hand=p.hand.filter(x=>x.id!==c.id); t.defense=c;
    r.phase=r.table.every(x=>x.defense)?"attack":"defend";
    r.turn=r.phase==="attack"?r.attacker:r.defender; r.message="Карта побита";
  } else if(msg.action==="transfer"){
    if(r.mode!=="transfer" || r.players.length<3 || r.phase!=="defend" || i!==r.defender) return tell(p,"Перевод доступен в переводном режиме при 3+ игроках.");
    const c=p.hand.find(x=>x.id===msg.cardId); if(!c)return tell(p,"Этой карты нет в руке.");
    if(!r.table.length || !r.table.every(x=>x.attack.rank===c.rank))return tell(p,"Для перевода нужна карта того же достоинства.");
    const next=(i+1)%r.players.length; if(next===r.attacker || r.table.length+1>r.players[next].hand.length)return tell(p,"Следующий игрок не может принять перевод.");
    p.hand=p.hand.filter(x=>x.id!==c.id);r.table.push({attack:c,defense:null,by:p.id,cheat:false});r.defender=next;r.turn=next;r.phase="defend";r.message=p.name+" перевёл ход";
  } else if(msg.action==="take"){
    if(i!==r.defender || r.phase!=="defend")return tell(p,"Сейчас нельзя брать.");
    nextRound(r,true);
  } else if(msg.action==="pass"){
    if(i!==r.attacker || r.phase!=="attack" || !r.table.length || r.table.some(x=>!x.defense))return tell(p,"Нельзя завершить атаку сейчас.");
    nextRound(r,false);
  } else if(msg.action==="cheat"){
    if(!r.cheatMode)return tell(p,"Режим шулера выключен.");
    if(p.cheater)return tell(p,"Ты уже пойман на шулерстве в этой партии.");
    if(i===r.defender || r.phase!=="attack")return tell(p,"Сейчас нельзя жульничать.");
    const c={id:"CHEAT-"+uid(),suit:msg.suit,rank:msg.rank};
    if(!suits.includes(c.suit)||!ranks54.includes(c.rank))return tell(p,"Некорректная карта.");
    r.table.push({attack:c,defense:null,by:p.id,cheat:true});r.turn=r.defender;r.phase="defend";
    r.lastCheat={player:p.id,card:c,tableIndex:r.table.length-1};r.message=p.name+" сделал подозрительный ход";
  } else if(msg.action==="check"){
    if(!r.cheatMode || !r.lastCheat)return tell(p,"Проверять нечего.");
    if(r.lastCheat.player===p.id)return tell(p,"Нельзя проверять собственный ход.");
    const x=r.lastCheat, offender=r.players.find(q=>q.id===x.player);
    if(x.tableIndex<r.table.length && r.table[x.tableIndex]?.cheat){
      const removed=r.table.splice(x.tableIndex,1)[0]; if(removed?.defense){const defender=r.players[r.defender];if(defender)defender.hand.push(removed.defense);} if(offender)offender.cheater=true;
      r.turn=r.attacker;r.phase="attack";r.message="Шулер пойман! Ход отменён.";
    } else r.message="Проверка не подтвердила обман.";
    r.lastCheat=null;
  }
}
function removePlayer(r,p) {
  const idx=r.players.indexOf(p); if(idx<0)return;
  r.players.splice(idx,1);
  if(r.owner===p.id)r.owner=r.players[0]?.id||null;
  if(r.players.length===0){rooms.delete(r.code);return;}
  if(r.started){r.started=false;r.table=[];r.message="Игрок вышел. Создатель может начать заново.";}
  broadcast(r);
}
wss.on("connection",ws=>{
  let room=null, player=null;
  ws.on("message",raw=>{
    let m;try{m=JSON.parse(raw.toString());}catch{return;}
    if(m.type==="list"){send(ws,{type:"rooms",rooms:[...rooms.values()].filter(x=>!x.started).map(publicRoom)});return;}
    if(m.type==="create"){
      const code=roomCode(); room={code,name:String(m.name||"Комната").slice(0,28),password:String(m.password||""),max:Math.max(2,Math.min(4,Number(m.max)||4)),mode:m.mode==="transfer"?"transfer":"throw",deckSize:Number(m.deckSize)===54?54:36,cheatMode:!!m.cheatMode,players:[],owner:null,started:false,deck:[],discard:[],table:[],trump:null,attacker:0,defender:1,turn:0,phase:"attack",message:"Ждём игроков",winner:null,lastCheat:null};
      rooms.set(code,room);
      player={id:uid(),name:String(m.playerName||"Игрок").slice(0,18),hand:[],ready:true,ws};room.players.push(player);room.owner=player.id;send(ws,{type:"joined",id:player.id,code});broadcast(room);return;
    }
    if(m.type==="join"){
      room=rooms.get(String(m.code||"").toUpperCase());
      if(!room)return send(ws,{type:"error",text:"Комната не найдена."});
      if(room.started||room.players.length>=room.max)return send(ws,{type:"error",text:"В комнате нет мест."});
      if(room.password!==String(m.password||""))return send(ws,{type:"error",text:"Неверный пароль."});
      player={id:uid(),name:String(m.playerName||"Игрок").slice(0,18),hand:[],ready:true,ws};room.players.push(player);send(ws,{type:"joined",id:player.id,code:room.code});broadcast(room);return;
    }
    if(!room||!player)return;
    action(room,player,m); if(room)broadcast(room);
  });
  ws.on("close",()=>{if(room&&player){player.ws=null;broadcast(room);}});
});
server.listen(PORT,"0.0.0.0",()=>console.log("Durak server listening on "+PORT));
