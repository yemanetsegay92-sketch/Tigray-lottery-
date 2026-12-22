const names=['admin','telegram','whatsapp','imo'];
const key=(tenant,name)=>'dm4.staff.'+tenant+'.'+name;
const email=s=>typeof s==='string'&&/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
export function identifier(input,tenant,storage){
  const value=input.trim(),name=value.toLowerCase();
  if(email(value))return value;
  if(!names.includes(name))throw Error('Use Admin, Telegram, WhatsApp, imo or your staff email.');
  let saved;
  try{if(tenant)saved=storage().getItem(key(tenant,name));}catch{}
  if(!email(saved))throw Error('On this browser, first sign in with your verified staff email and select Remember username.');
  return saved;
}
export function remember(user,scope,tenant,storage){
  if(!tenant||user?.tenantId!==tenant||user.emailVerified!==true||!email(user.email)||!names.includes(scope))return false;
  try{storage().setItem(key(tenant,scope),user.email);return true;}catch{return false;}
}
