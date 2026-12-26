import {readFile,realpath,lstat,access} from 'node:fs/promises';
import {constants} from 'node:fs';
import {posix as path} from 'node:path';

const denied=()=>({readable:false,writable:false,deletable:false});
const canonical=p=>typeof p==='string'&&p.startsWith('/')&&p!=='/'&&path.normalize(p)===p&&!p.endsWith('/')&&!/[\x00-\x1f\x7f]/.test(p);
const within=(p,root)=>root==='/'?p.startsWith('/'):p===root||p.startsWith(root+'/');
const decode=value=>value.replace(/\\(040|011|012|134)/g,(_,octal)=>String.fromCharCode(parseInt(octal,8)));

export function parseMountInfo(text){
  return text.trim().split('\n').filter(Boolean).map(line=>{
    const [left,right,...extra]=line.split(' - '),fields=left.split(' '),tail=right?.split(' ');
    if(extra.length||fields.length<6||!tail||tail.length!==3||!/^\d+$/.test(fields[0]))throw new Error('Invalid mountinfo');
    return {id:Number(fields[0]),device:fields[2],root:decode(fields[3]),path:decode(fields[4]),readonly:fields[5].split(',').includes('ro')||tail[2].split(',').includes('ro')};
  });
}

export function createMountAccess({root='/shares',privatePaths=[],readMountInfo=()=>readFile('/proc/self/mountinfo','utf8')}={}){
  if(!canonical(root))throw new Error('Invalid share root');
  async function snapshot(){
    const mounts=parseMountInfo(await readMountInfo());
    // Stacked mounts: the visible (last) entry determines access at each path.
    const visible=new Map(mounts.map(m=>[m.path,m]));
    const roots=[];
    for(const mount of visible.values()){
      if(path.dirname(mount.path)!==root||!canonical(mount.path))continue;
      try{if(await realpath(mount.path)!==mount.path||!(await lstat(mount.path)).isDirectory())continue;}
      catch(error){if(['ENOENT','ENOTDIR','EACCES'].includes(error.code))continue;throw error;}
      roots.push(mount.path);
    }
    const current=[...visible.values()];
    const physical=p=>{
      const mount=current.filter(m=>within(p,m.path)).sort((a,b)=>b.path.length-a.path.length)[0];
      if(!mount)throw new Error('Missing private directory mount identity');
      return {device:mount.device,path:path.join(mount.root,path.relative(mount.path,p))};
    };
    for(const privatePath of privatePaths){
      const privateLocation=physical(privatePath);
      for(const mount of current){
        if(!roots.some(r=>within(mount.path,r)))continue;
        if(mount.device===privateLocation.device&&(within(mount.root,privateLocation.path)||within(privateLocation.path,mount.root)))throw new Error('Private data and shared mount sources overlap');
      }
    }
    return {mounts:current,roots:roots.sort()};
  }
  async function checkWith(p,{mounts,roots}){
    if(!canonical(p))return denied();
    const grant=roots.find(r=>within(p,r));if(!grant)return denied();
    try{
      if(await realpath(p)!==p)return denied();
      const info=await lstat(p);if(!info.isFile()&&!info.isDirectory())return denied();
      const permits=async mode=>access(p,mode|(info.isDirectory()?constants.X_OK:0)).then(()=>true,e=>{if(['EACCES','EPERM','EROFS'].includes(e.code))return false;throw e;});
      const readonly=mounts.some(m=>m.readonly&&within(p,m.path)&&within(m.path,grant));
      const readable=await permits(constants.R_OK),writable=!readonly&&await permits(constants.W_OK);
      return {readable,writable,deletable:false};
    }catch(error){if(['ENOENT','ENOTDIR','EACCES','ELOOP'].includes(error.code))return denied();throw error;}
  }
  return {
    async list(){const state=await snapshot(),roots=[];for(const p of state.roots){const rights=await checkWith(p,state);if(rights.readable||rights.writable)roots.push(p);}return roots;},
    async check(p){return checkWith(p,await snapshot());},
  };
}
