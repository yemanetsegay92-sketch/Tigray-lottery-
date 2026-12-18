const { adminDb } = require('./_lib');
const { getAuth } = require('firebase-admin/auth');
const { verifyAdminIdentity } = require('../../lib/admin-auth');

module.exports = async (req,res)=>{
  // Keep the existing GET contract. The desktop POST has independent device authentication.
  if(req.method==='POST' && req.query?.yoasDesktop==='1')
    return require('../../lib/yoas/desktop-intake.cjs')(req,res);
  if(req.method!=='GET') return res.status(405).json({ok:false,error:'Method not allowed'});
  try{
    const authz=req.headers.authorization||'';
    if(!authz.startsWith('Bearer ')) return res.status(401).json({ok:false,error:'Missing Firebase ID token.'});
    const db=adminDb();
    const {caller:{uid}}=await verifyAdminIdentity(db,getAuth(),authz.slice(7));
    const p=await db.collection('users').doc(uid).get();
    if(!p.exists || p.data().role!=='lotteryAdmin') return res.status(403).json({ok:false,error:'Only a Lottery Admin can use this endpoint.'});
    const d=p.data();
    const connected=!!d.telegramChatId && (d.telegramBot==='admin' || !d.telegramBot);
    return res.status(200).json({ok:true,connected,username:d.telegramUsername||'',firstName:d.telegramFirstName||'',bot:d.telegramBot||'admin'});
  }catch(e){
    console.error(e);
    return res.status(e.statusCode||500).json({ok:false,error:e.statusCode?e.message:'Could not read Telegram status.'});
  }
};
