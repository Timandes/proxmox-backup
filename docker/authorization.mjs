import http from 'node:http';
import {chmod} from 'node:fs/promises';
import {timingSafeEqual} from 'node:crypto';

export async function startAuthorization({socketPath,token,uid,access}){
  if(typeof token!=='string'||!token||!Number.isSafeInteger(uid)||uid<0)throw new Error('Invalid authorization runtime');
  const expected=Buffer.from('Bearer '+token);
  const server=http.createServer(async(req,res)=>{
    const reply=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
    try{
      const headers=req.headersDistinct,header=headers.authorization;
      const actual=Buffer.from(header?.length===1?header[0]:'');
      if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return reply(403,{code:1});
      if(req.method!=='POST'||req.url!=='/api/v1/trimapp'||headers['content-type']?.length!==1||headers['content-type'][0]!=='application/json')return reply(400,{code:1});
      let size=0;const chunks=[];
      for await(const chunk of req){size+=chunk.length;if(size>4096){reply(413,{code:1});return;}chunks.push(chunk);}
      const body=JSON.parse(Buffer.concat(chunks));
      if(body.appName!=='proxmox-backup'||!body.data||typeof body.data!=='object'||Array.isArray(body.data))return reply(400,{code:1});
      if(body.req==='trim.file.getSharedAccessibleFolders')return reply(200,{code:0,data:{paths:await access.list()}});
      if(body.req==='trim.file.checkUserACL'){
        if(body.data.uid!==uid)return reply(403,{code:1});
        const permissions=await access.check(body.data.path);
        return reply(200,{code:0,data:[{path:body.data.path,...permissions}]});
      }
      reply(400,{code:1});
    }catch{if(!res.headersSent)reply(503,{code:1});else res.destroy();}
  });
  server.requestTimeout=5000;server.headersTimeout=5000;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(socketPath,resolve);});
  try{await chmod(socketPath,0o600);}catch(error){server.close();throw error;}
  return {server,close:()=>new Promise((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeIdleConnections();})};
}
