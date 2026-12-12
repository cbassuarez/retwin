
const icon=(name)=>`<svg class="ic" aria-hidden="true" viewBox="0 0 24 24">${icons[name]||icons.info}</svg>`
const status=(over)=>`<div class="status ${over?'over':''}" aria-hidden="true">9:41
<svg viewBox="0 0 71 16"><rect x="1" y="9" width="3" height="5" rx="1"/><rect x="5.5" y="7" width="3" height="7" rx="1"/><rect x="10" y="4" width="3" height="10" rx="1"/><rect x="14.5" y="2" width="3" height="12" rx="1"/>
<path d="M23 5a12 12 0 0 1 18 0l-2 2a9 9 0 0 0-14 0Zm3.2 3.3a8 8 0 0 1 11.6 0l-2 2a5 5 0 0 0-7.6 0zm3.3 3.2a3.5 3.5 0 0 1 5 0L32 14z"/><rect x="45" y="2" width="23" height="12" stroke="currentColor" stroke-opacity=".45" rx="3" fill="none"/><rect x="46.8" y="3.8" width="19.4" height="8.4" rx="1.5"/><path d="M69.5 6q3 2 0 4z"/></svg></div>`
const btn=(go,content,cls='link',label='')=>`<button type="button" data-go="${go}" class="${cls}" ${label?'aria-label="'+label+'"':''}>${content}</button>`
const action=(to,label,ico)=>btn(to,(ico?icon(ico):'')+label,'primary')
const next=(to,ico,title,desc='')=>btn(to,icon(ico)+`<div><strong>${title}</strong>${desc?'<span class="desc">'+desc+'</span>':''}</div>`+icon('chevron-right'),'choice')
const head=(to,label,more='',text='Back')=>`<div class="top">${to?btn(to,icon('chevron-left')+text,'back'):'<i class="spacer"></i>'}<span class="title">${label}</span>${more||'<i class="spacer"></i>'}</div>`
const lower=(html)=>`<footer class="footer">${html}</footer>`
const content=(html)=>`<div class="scroll"><div class="content">${html}</div></div>`
const fileinfo=()=>`<div class="fileinfo"><div class="thumb"></div><div><strong>${name}</strong><p>Today · Saved on this phone</p></div></div>`
const priv=(txt,ico='lock-keyhole')=>`<div class="privacy">${icon(ico)}<span>${txt}</span></div>`
const intro=(h,txt)=>`<h1>${h}</h1><div class="space8"></div><p>${txt}</p>`
const tip=(text)=>`<p class="stage-note">${text}</p>`
const list=(arr)=>`<div class="details">${arr.map(([k,v])=>`<div><span>${k}</span><strong>${v}</strong></div>`).join('')}</div>`
const logo=document.querySelector('.wordmark').innerHTML
const tech=()=>{
 const xs=Array.from({length:13},(_,i)=>`<path d="M${i*18} 0V126"/>`).join('')
 const ys=Array.from({length:8},(_,i)=>`<path d="M0 ${i*18}H216"/>`).join('')
 return `<svg class="plan" viewBox="0 0 348 207" fill="none" stroke="currentColor" stroke-linejoin="round" aria-label="Axonometric drawing of the gallery and its tape outline" role="img">
 <defs><pattern id="hatch" patternUnits="userSpaceOnUse" width="4" height="4" patternTransform="rotate(-28)"><path d="M0 0V4" stroke="currentColor" opacity=".28" stroke-width="1.2"/></pattern></defs>
 <g transform="matrix(1 .297 -.81 .45 117 75)" opacity=".26" stroke-width=".9">${xs}${ys}</g>
 <g stroke-width="1" stroke-dasharray="3 4" opacity=".7"><path d="M41 80v68M118 17v78M313 69v81M214 143v49"/></g>
 <g fill="var(--paper)"><path d="M118 87L313 144V67L118 10z M256 89c0 17-14 25-31 20s-31-21-31-39 14-26 31-21 31 22 31 40z" fill-rule="evenodd" stroke-width="1.5"/>
 <path d="M118 87 C93 115 54 99 42 131V72C70 44 105 55 118 10Z" fill="var(--steel)" stroke-width="1.3"/>
 <path d="M118 87 C93 115 54 99 42 131V72C70 44 105 55 118 10Z" fill="url(#hatch)"/>
 <path d="M313 144 C258 148 260 154 215 178V136C276 103 232 99 313 67Z" fill="var(--pale)" stroke-width="1.4"/>
 <path d="M313 144 C258 148 260 154 215 178V136C276 103 232 99 313 67Z" fill="url(#hatch)"/></g>
 <path d="M41 146C58 116 97 127 118 102L313 159C258 163 251 172 215 193" stroke="var(--ink)" stroke-width="7"/>
 <path d="M41 146C58 116 97 127 118 102L313 159C258 163 251 172 215 193" stroke="#bef21a" stroke-width="5.2"/>
 <g stroke-width=".9"><path d="M34 137l16 17m-16 0 16-17m164 46v19m-10-10h21M53 157l138 42M54 153l-3 8m142 33-3 9"/>
 <g fill="currentColor" stroke="none"><circle cx="42" cy="146" r="2.4"/><circle cx="215" cy="193" r="2.4"/></g></g>
 </svg>`
}
let name='West gallery',active=false,from='projects',prev='settings',file='report',nextJob=false,shown=100
const files={
 report:['file-text','Share report','Measurements, notes and missed checks','West gallery.report.retwin.json','Your recipient can review the recorded checks, including missed points. Live camera estimates stay out of the report.','Share report','The report opens read-only in Retwin.'],
 plan:['send','Send plan','Give someone a fresh copy for taping','West gallery.plan.retwin.json','Includes the outline, tape widths, colors and sides. The recipient places it in their own room.','Share plan','No source scan or prior checks. Use a QR code for small plans.'],
 backup:['folder-down','Export backup','Keep a copy of your project and checks','West gallery.retwin.json','Save the layout, settings and recorded checks to Files. Keep the original scan alongside it.','Save to Files','Your source file is separate. Keep Gallery-tape.glb too.'],
 print:['printer','Print field sheet','Room map, tape runs and measurements','West gallery.pdf','Retwin draws the tape runs over any mapped floors and walls, with lengths and reference marks.','Preview print options','Use the written dimensions. The drawing is not life-size.']}
function page(screen){
 const cam=(scene)=>`<div class="art" style="background-image:var(--${scene})"></div>`
 const stop=()=>`<div class="top">${btn('projects',icon('x'),'circle','Leave camera')}<span class="lock">${icon('lock-keyhole')} Locked</span>${btn('settings',icon('settings'),'circle','Settings')}</div>`
 if(screen==='camera')return cam('photo')+stop()+`<span class="sample">Sample reading · Simulation</span>
 <div class="dock">
 <div class="row"><strong>Tape offset</strong><b class="mono metric">≈ 3 mm</b></div>
 <p class="small">Single-view estimate at this spot. Check critical marks separately.</p>
 <div class="vision">${btn('eye',icon('eye'),'','Hide twin')}<input type="range" min="0" max="100" value="100" aria-label="Twin opacity"><span class="mono">100%</span></div>
 ${action('saved','Finish job')}</div>`
 if(screen==='saved')return cam('photo')+`<div class="top">${btn('camera',icon('chevron-left')+'Camera','bubble') }${btn('projects','Done','bubble')}</div>
 <section class="wash">
 <div class="kicker">${icon('circle-check')} Saved on this phone</div>
 <div class="project"><h1>${name}</h1>${btn('rename',icon('pencil'),'','Rename job')}</div>
 <p class="meta">Today · 1 tape run · 24 mm blue tape</p>
 ${btn('checks',icon('clipboard-check')+'<div class="text"><strong>4 of 6 marks checked</strong><span class="caption">2 still need a measurement</span></div>'+icon('chevron-right'),'summary')}
 <p class="footnote">Your plan and checks are saved. Reopening the camera later requires a new alignment.</p>
 ${action('share','Share or export','share')}
 </section>`
 if(screen==='rename')return head('saved','Job name')+content(`<label class="label" for="name">Project name</label><input id="name" class="fake" maxlength="26" value="${name}"><p class="stage-note">This changes the name in this demo only.</p>`)+lower(action('renameSave','Save name'))
 if(screen==='checks')return head('saved','Recorded checks')+content(intro('4 of 6 checked','Sample measurements from this job. A live camera estimate never counts as an independent check.')+list(['Left corner','Back left','Midpoint','Back right','Front return','Right end'].map((k,j)=>[k,['2 mm','4 mm','3 mm','2 mm','Unchecked','Unchecked'][j]]))+priv('Unmeasured marks stay visible on your report.','info'))+lower(action('camera','Return to camera')+btn('saved','Back to summary'))
 if(screen==='share')return head('saved','',btn('projects','Done','txt'))+content(`<h1>Share or export</h1>${fileinfo()}<div class="menu">${Object.entries(files).map(([id,[ico,title,desc]])=>next(id,ico,title,desc)).join('')}</div>${priv('The original scan stays on this phone. Keep a separate copy if you need it elsewhere.')}`)
 if(files[screen]){
  const [ico,title,desc,filename,feed,act,note]=files[screen]
  return head('share','')+content(`<div class="lg">${icon(ico)}</div>${intro(title,feed)}<div class="slected">${icon(ico)}<strong style="font-size:14px;overflow-wrap:anywhere">${filename.replace('West gallery',name)}</strong></div>${priv(note)}${screen==='print'?'<a class="sample-link" href="./Retwin-field-sheet.pdf" target="_blank" rel="noopener">Open sample field sheet (PDF) '+icon('external-link')+'</a>':''}`)+lower(action('handoff',act,ico)+(screen==='report'||screen==='plan'?btn('handoff','Download instead'):btn('share','Cancel')))
 }
 if(screen==='handoff') return head('share','')+content(`<div class="lg">${icon(files[file][0])}</div>${intro('Ready to hand off','The app would open the phone’s share, file or print menu here. This prototype hasn’t sent or saved a file.')}${fileinfo()}<span class="tag">${files[file][1]}</span>`)+lower(action('projects','Done')+btn('share','Share something else'))
 if(screen==='projects')return `<div class="top"><div class="wordmark" style="width:100px;color:var(--blue)">${logo}</div>${btn('settings',icon('settings'),'circle','Settings')}</div>`+content(`<div class="space24"></div><h1>On this phone</h1><div class="space8"></div><p>Open a saved job or start a new one.</p><div class="space24"></div><button data-go="saved" style="display:block;text-align:left"><div style="height:170px;background:var(--photo) center 55%/cover;border-radius:12px"></div><div style="display:flex;align-items:center;justify-content:space-between;margin-top:12px"><h2>${name}</h2>${icon('chevron-right')}</div><p class="small" style="margin-top:5px">4 of 6 marks checked · Today</p></button><div class="space24"></div><div class="menu">${next('settings','key-round','Retwin Field',active?'Active on this device':'Your first job stays free')}</div>`)+lower(action('second','New job','plus')+btn('share','Export an existing job'))
 if(screen==='second')return cam('soft')+`<div class="top">${btn('projects',icon('x'),'circle','Leave preview')}<span class="lock">${icon('lock-keyhole')} Locked</span>${btn('settings',icon('settings'),'circle','Settings')}</div><span class="sample">Example · Second job</span><div class="wash"><div class="kicker">${icon('scan-line')} Placement preview</div>${intro('East gallery',active?'Field is active on this phone.':'You can still edit, check and export this plan for free. Starting another tape-out requires Field.')}<div class="space16"></div>${action(active?'camera2':'field',active?'Start taping':'See Field options') }${btn('projects','Keep planning for free')}</div>`
 if(screen==='camera2')return cam('photo')+`<div class="top">${btn('projects',icon('x'),'circle','Close preview')}<span class="lock">${icon('lock-keyhole')} Locked</span>${btn('projects','Done','bubble')}</div><span class="sample">Demo · Field active</span><div class="wash">${intro('Ready to tape.','Set your phone on a stable surface or tripod. Keep it still while you tape.')}<div class="space16"></div>${action('projects','End demo')}</div>`
 if(screen==='settings')return head('projects','Settings')+content(`<div class="space24"></div>${intro('Retwin Field',active?'This device is activated for offline work.':'Your first complete job is free. Return to it any time, including repeat visits.')}<div class="space24"></div><div class="menu">${active?next('active','badge-check','Field v1 is active','View license'):next('field','key-round','Get Field','US$99 once per operator') }${next('code','wallet-cards','Enter code','Activate a purchase on this phone') }${next('recover','mail','Recover by email','Get your existing code back') }</div>${priv('Activation does not back up projects or upload your scans.','hard-drive')}`)+lower(btn('projects','Back to my jobs'))
 if(screen==='field')return head(from,'',btn('terms',icon('circle-help'),'txt','Offer details'))+content(`<div class="kicker">${icon('key-round')} Field license · v1</div><h1>Retwin Field</h1><div class="space8"></div><p>Unlimited tape-outs on your devices. Keep version 1 for good.</p>${tech()}<div class="benefit">${icon('check')} One operator, including paid work</div><div class="benefit">${icon('check')} Work offline after activation</div><div class="benefit">${icon('check')} Your first job and exports stay free</div><div class="priceblock"><div class="price">US$99<span>One-time purchase</span></div><p class="small">Plus applicable tax. No subscription.</p></div>`)+lower(action('pay','Continue to Stripe','arrow-up-right')+btn('code','Already purchased?'))
 if(screen==='terms')return head('field','Field v1')+content(intro('What’s included','The proposed license covers one named field operator across their devices. Anyone can prepare, share and review plans for free.')+list([['License','US$99 + tax'],['v1 updates','Included'],['Direct refund window','30 days'],['Major upgrades','Optional']])+tip('You can buy for someone else and assign the operator by email. Your activation code never appears in a shared plan.'))+lower(btn('field','Back to Field'))
 if(screen==='pay')return head('field','Checkout preview')+content(`<div class="lg">${icon('wallet-cards')}</div>${intro('Continue with Stripe','In the released app, Stripe would collect payment and send the receipt. This is a simulation.')}${list([['Retwin Field v1','US$99'],['Quantity','1 operator'],['Tax','At checkout']])}${priv('No payment details are collected in this demo.')}`)+lower(action('operator','Simulate successful checkout')+btn('field','Cancel'))
 if(screen==='operator')return head('pay','Activation')+content(`<div class="space24"></div>${intro('Who will use Field?', 'Choose the operator. They’ll confirm their email and receive a private activation code. The buyer keeps the receipt.')}<div class="space24"></div><div class="menu">${next('code','user-round','I’ll use it','Use the receipt email') }${next('assigned','send','Someone else','Assign by email instead')}</div>${priv('This is a demo. No emails will be sent.')}`)
 if(screen==='assigned')return head('operator','Assign a license')+content(intro('Invite the operator','A private confirmation link would go to the operator’s email address.')+'<span class="label">Example operator</span><div class="fake">team@example.com</div>'+tip('Demo only. No email will be sent.'))+lower(action('code','Preview operator activation'))
 if(screen==='code')return head(prev,'Activation')+content(`<div class="lg">${icon('key-round')}</div>${intro('Activate this phone','Use the private code from your Field email. You can use the same code on your other devices.')}<span class="label">Example activation code</span><div class="fake mono">DEMO · •••• · •••• · 04A7</div>${priv('Only the demo state will change. No account is created.')}`)+lower(action('active','Activate in demo')+btn('recover','Recover by email'))
 if(screen==='recover')return head('settings','Recovery')+content(`<div class="lg">${icon('mail')}</div>${intro('Recover Field','Use the email that bought or activated Field. If it matches a license, you’ll get a private recovery link.')}<span class="label">Example email</span><div class="fake">operator@example.com</div>${priv('The link restores your license. It can’t recover local projects.')}`)+lower(action('email','Preview recovery email')+btn('code','I have my code'))
 if(screen==='email')return head('recover','Recovery')+content(`<div class="lg">${icon('mail')}</div>${intro('Check your email','If your email matches a license, open the link on this device to retrieve your private Field code.')}${tip('This is a preview. No message was sent.')}`)+lower(action('code','Simulate opening link'))
 if(screen==='active')return head('projects','Field v1')+content(`<div class="lg">${icon('badge-check')}</div>${intro('Field is active','This phone can now start jobs offline. Keep your code for your other devices.')}${list([['Operator','operator@example.com'],['License','Version 1'],['Status','Demo only']])}`)+lower(nextJob?action('second','Return to job')+btn('projects','My jobs'):action('projects','My jobs'))
 return page('saved')
}

