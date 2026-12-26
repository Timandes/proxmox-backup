import {execFileSync} from 'node:child_process';
const image=process.argv[2]??'proxmox-backup:local';
execFileSync('docker',['run','--rm','--platform','linux/amd64','--entrypoint','node',image,'-e',`
  const fs=require('fs');
  fs.accessSync('/usr/lib/ssl/cert.pem',fs.constants.R_OK);
  if(!fs.readFileSync('/usr/lib/ssl/cert.pem','utf8').includes('-----BEGIN CERTIFICATE-----'))throw Error('Missing CA bundle');
  for(const file of fs.readdirSync('/etc/ssl/certs'))fs.accessSync('/etc/ssl/certs/'+file,fs.constants.R_OK);
  console.log('PASS system CA bundle and all hashed certificate links are readable');
`],{stdio:'inherit'});
