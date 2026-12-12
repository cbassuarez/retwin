const fs=require('fs')
const base='/Users/seb/retwin'
const mod=base+'/node_modules'
const data=(file,type)=>'data:'+type+';base64,'+fs.readFileSync(file).toString('base64')
const font=(name,w)=>"@font-face{font-family:"+name+";font-style:normal;font-weight:"+w+";src:url("+data(mod+'/@fontsource/ibm-plex-'+name+'/files/ibm-plex-'+name+'-latin-'+w+'-normal.woff2','font/woff2')+") format('woff2')}"
;(async()=>{
 let icons={}
 for(const name of 'share download file-text printer chevron-right chevron-left arrow-right arrow-up-right check check-circle-2 lock-keyhole circle-help x scan-line shield-check smartphone settings plus ellipsis pencil rotate-ccw ruler folder-down mail arrow-left hard-drive file-box cloud-off user-round key-round eye eye-off move-3d chevrons-up-down badge-check folder-open qr-code badge-info check-check files external-link refresh-ccw info panels-top-left circle-dashed wallet-cards layers circle-check circle-alert clipboard-check send sun moon undo-2'.split(' ')){
 const file=mod+'/lucide-react/dist/esm/icons/'+name+'.mjs'
 if(!fs.existsSync(file)) continue
 const node=(await import(file)).__iconNode
 if(node) icons[name]=node.map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).filter(([a])=>a!=='key').map(([a,b])=>a+'="'+b+'"').join(' ')+'/>').join('')
 }
 let html=fs.readFileSync('flow.html','utf8')
 .replace('</script>',()=>fs.readFileSync('interactions.js','utf8')+'\n'+fs.readFileSync('router.js','utf8')+'\n</script>')
 .replace('/*FONTS*/' ,[400,500,600].map(w=>font('sans',w)).join('')+font('mono',500))
 .replace("'BURLEY'",()=>"'"+data(base+'/src/styles/crepe.webp','image/webp')+"'")
 .replace("'GALLERY'",()=>"'"+data('model.jpg','image/jpeg')+"'").replace("'LESSMODEL'",()=>"'"+data('model20.jpg','image/jpeg')+"'").replace("'BARE'",()=>"'"+data('model0.jpg','image/jpeg')+"'")
 .replace('BRANDART',fs.readFileSync(base+'/public/retwin.svg','utf8').replaceAll('#F8F7F1','currentColor'))
 .replace('ICONSET',JSON.stringify(icons))
 .replace('/*NOTICES*/','/*'+[mod+'/lucide-react/LICENSE',mod+'/@fontsource/ibm-plex-sans/LICENSE'].map(f=>fs.readFileSync(f,'utf8').replaceAll('*/','')).join('\n')+'*/')
 fs.writeFileSync('../../outputs/Retwin-mobile.html',html)
})()
