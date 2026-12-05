"""Real headed Chromium + actual noVNC client, using only a local fixture."""
import asyncio,os,sys,tempfile,zipfile,threading,time,socket,urllib.request,json,re
from pathlib import Path
from playwright.async_api import async_playwright,expect
import uvicorn
from fastapi import FastAPI
private=Path('private-data').resolve()
sys.path.insert(0,str(private/'runner'))
import interactive_workspace as iw
with tempfile.TemporaryDirectory() as temp:
 root=Path(temp)
 with zipfile.ZipFile(private/'runner'/'engine-source.zip') as z:z.extract('tools/intervention_relay.py',root);z.extract('tools/event_preview_worker.py',root)
 sys.path.insert(0,str(root))
 os.environ['RUNNER_API_KEY']='fixture-'+('a'*32)
 with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
 origin=f'http://127.0.0.1:{port}'
 # Use the HTTP loopback fixture only; deployment uses fixed Railway HTTPS/WSS.
 iw.ORIGIN=origin;iw.PAGE=iw.PAGE.replace("'wss://'+location.host","'ws://'+location.host")
 original_headers=iw.headers
 def headers():
  h=original_headers();h['Content-Security-Policy']=h['Content-Security-Policy'].replace('wss://autonomous-career-agent-private-data-production.up.railway.app','ws://127.0.0.1:'+str(port));return h
 iw.headers=headers
 app=FastAPI()
 lane=asyncio.Lock();w=iw.register(app,lane)
 server=uvicorn.Server(uvicorn.Config(app,host='127.0.0.1',port=port,log_level='warning',access_log=False))
 thread=threading.Thread(target=server.run,daemon=True);thread.start()
 deadline=time.monotonic()+10
 while not server.started:
  if time.monotonic()>deadline:raise RuntimeError('fixture server startup')
  time.sleep(.1)
 def ticket():
  req=urllib.request.Request(origin+'/workspace/ticket',method='POST',data=b'{"portal":"blank"}',headers={'Authorization':'Bearer '+os.environ['RUNNER_API_KEY'],'Content-Type':'application/json'})
  return json.loads(urllib.request.urlopen(req,timeout=5).read())['url']
 async def test():
  async with async_playwright() as p:
   browser=await p.chromium.launch(headless=True,args=['--no-sandbox'])
   context=await browser.new_context()
   assert (await context.request.get(origin+'/workspace/state')).status==401
   assert (await context.request.get(origin+'/workspace/assets/core/rfb.js')).status==401
   url=ticket();page=await context.new_page()
   await page.goto(url)
   await expect(page.locator('#status')).to_have_text(re.compile(r'^Connected'),timeout=45000)
   await page.locator('#screen canvas').wait_for()
   assert await page.locator('#screen canvas').count()==1
   assert lane.locked()
   # Transfer the exact existing desktop to the worker lane, with real X11 input lock.
   assert w.active['socket']
   a=await w.begin_execution(w.active['workspace_id'])
   assert a['execution'] and lane.locked()
   # Attach to the EXACT visible browser, not a second Chromium.
   remote=await p.chromium.connect_over_cdp('http://127.0.0.1:9222')
   ctx=remote.contexts[0];target=ctx.pages[0]
   await target.goto('data:text/html,<input id=answer>')
   await target.locator('#answer').fill('same-browser-fixture')
   assert await target.locator('#answer').input_value()=='same-browser-fixture'
   from portal_sessions import seal,unseal
   synthetic={'cookies':[{'name':'fixture','value':'test','domain':'.naukri.com','path':'/','expires':-1,'httpOnly':True,'secure':True,'sameSite':'Lax'}],'origins':[]}
   token=seal('naukri',synthetic,os.environ['RUNNER_API_KEY'])
   restored=unseal('naukri',token,os.environ['RUNNER_API_KEY'])
   await ctx.add_cookies(restored['cookies'])
   assert any(c['name']=='fixture' for c in await ctx.cookies('https://www.naukri.com'))
   # Manual input must be blocked at the VNC server, not just in JavaScript.
   await target.bring_to_front()
   await target.locator('#answer').focus()
   await page.locator('#screen canvas').focus()
   await page.keyboard.type('blocked-input')
   await asyncio.sleep(.5)
   assert await target.locator('#answer').input_value()=='same-browser-fixture'
   await w.end_execution(a,'ATS_REVIEW_READY')
   assert not a['execution'] and a['stage']=='manual_review' and lane.locked()
   assert await target.locator('#answer').input_value()=='same-browser-fixture'
   await target.locator('#answer').focus()
   await page.locator('#screen canvas').focus()
   await page.keyboard.type('manual-input')
   await asyncio.sleep(.5)
   assert 'manual-input' in await target.locator('#answer').input_value()
   print('REAL_INPUT_GATE_HANDOVER',json.dumps({'real_server_gate':True,'manual_input_blocked':True,'manual_input_restored':True,'same_filled_tab_survived':True,'one_execution_per_workspace':not await w.availability(a['workspace_id'])}))
   print('VISIBLE_CDP_SESSION_FIXTURE',json.dumps({'same_visible_browser':True,'fill_verified':True,'synthetic_encrypted_cookie_restored':True,'employer_network_used':False}))
   # Real noVNC keyboard/mouse input to headed Chromium; no employer website involved.
   canvas=page.locator('#screen canvas');await canvas.click(position={'x':250,'y':150})
   await page.keyboard.press('Control+l')
   await page.keyboard.type('about:blank')
   await page.keyboard.press('Enter')
   await page.locator('#close').click()
   await expect(page.locator('#status')).to_have_text('Browser closed',timeout=15000)
   assert not lane.locked()
   assert (await context.request.get(origin+'/workspace/state')).status==401
   await browser.close()
   print('INTERACTIVE_WORKSPACE_FIXTURE',json.dumps({'real_headed_chromium':True,'real_novnc_connection':True,'remote_canvas':True,'keyboard_mouse_sent':True,'unauthenticated_assets_denied':True,'lane_released':True,'employer_network_used':False,'applications_submitted':0}))
 try:asyncio.run(test())
 finally:
  if w.active:asyncio.run(w.close(w.active['token']))
  server.should_exit=True;thread.join(timeout=10)
