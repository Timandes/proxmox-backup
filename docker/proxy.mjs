import http from 'node:http';

function forwarded(headers){
  const blocked=new Set(['connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade']);
  for(const name of String(headers.connection??'').split(','))blocked.add(name.trim().toLowerCase());
  return Object.fromEntries(Object.entries(headers).filter(([name])=>!blocked.has(name.toLowerCase())&&!name.toLowerCase().startsWith('x-trim-')));
}

export async function startProxy({socketPath,uid,host='0.0.0.0',port=4173,healthy=()=>true}){
  const server=http.createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/healthz'){
      let ready=false;try{ready=await healthy()===true;}catch{}
      res.writeHead(ready?200:503,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({ready}));return;
    }
    if(req.method==='GET'&&req.url==='/'){res.writeHead(308,{Location:'/app/proxmox-backup/'});res.end();return;}
    if(!req.url.startsWith('/')||req.url.startsWith('//')){res.writeHead(400);res.end();return;}
    // Strip external identities and hop-by-hop headers before inserting our
    // process identity; a Connection token cannot remove the trusted headers.
    const headers={...forwarded(req.headers),'x-trim-userid':String(uid),'x-trim-isadmin':'true'};
    const upstream=http.request({socketPath,path:req.url,method:req.method,headers,agent:false},response=>{
      res.writeHead(response.statusCode,forwarded(response.headers));response.pipe(res);
      response.on('error',()=>res.destroy());
    });
    upstream.on('error',()=>{
      if(res.headersSent){res.destroy();return;}
      res.writeHead(502,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end('{"error":"workflow_unavailable"}');
    });
    req.on('aborted',()=>upstream.destroy());req.on('error',()=>upstream.destroy());
    res.on('close',()=>{if(!res.writableFinished)upstream.destroy();});
    req.pipe(upstream);
  });
  server.on('upgrade',(_req,socket)=>socket.destroy());
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});
  let closing;
  return {server,close(){return closing??=new Promise((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeIdleConnections();});}};
}
