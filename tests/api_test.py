import json, urllib.request, http.cookiejar, sys, os, re
BASE='http://127.0.0.1:8798/api.php?action='
jar=http.cookiejar.CookieJar()
op=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
csrf=''
def call(action, body=None, method=None, expect_ok=True):
    url=BASE+action
    data=None; headers={}
    if body is not None:
        data=json.dumps(body).encode(); headers['Content-Type']='application/json'
    if method=='POST' or body is not None:
        headers['X-CSRF-Token']=csrf
    req=urllib.request.Request(url, data=data, headers=headers, method=method or ('POST' if body is not None else 'GET'))
    try:
        r=op.open(req); raw=r.read()
    except urllib.error.HTTPError as e:
        raw=e.read(); 
        try: return json.loads(raw)
        except: return {'raw':raw.decode(errors='replace'),'status':e.code}
    txt=raw.decode()
    if 'text/event-stream' in r.headers.get('content-type','') or txt.startswith(': astra-chat'): return txt
    try: return json.loads(txt)
    except Exception as e: print('NONJSON:', txt[:300]); raise
b=call('bootstrap'); assert b['ok']; csrf=b['csrf']; print('providers:', [p['id'] for p in b['config']['providers']])
assert b['auth']['authenticated'] is True
# save provider key pointing to mock
r=call('save_provider', {'id':'deepseek','base_url':'http://127.0.0.1:8799/v1','api_key':'sk-test-1234567890','models':['deepseek-flash','deepseek-v4-pro']}); assert r['ok'], r
assert r['provider']['has_key'] and r['provider']['key_hint']=='sk-t…7890', r['provider']
assert 'api_key' not in r['provider']
# save openai style with claude? configure custom anthropic + gemini pointing at mock
r=call('save_provider', {'id':'claude','base_url':'http://127.0.0.1:8799/v1','api_key':'sk-ant-test-123456','models':['claude-sonnet-5-6']}); assert r['ok'], r
r=call('save_provider', {'id':'gemini','base_url':'http://127.0.0.1:8799/v1beta','api_key':'AIza-test-12345678','models':['gemini-4-neon']}); assert r['ok'], r
# fetch models
r=call('fetch_models', {'id':'deepseek','draft':{}}); assert r['ok'] and r['models']==['deepseek-flash','deepseek-v4-pro','mock-model-b'], r
r=call('fetch_models', {'id':'claude','draft':{}}); assert r['ok'] and 'claude-opus-5-6' in r['models'], r
r=call('fetch_models', {'id':'gemini','draft':{}}); assert r['ok'] and r['models']==['gemini-4-carbon','gemini-4-neon'], r
# custom provider openai type
r=call('create_provider', {}); assert r['ok']; cid=r['provider']['id']; print('custom id', cid)
r=call('save_provider', {'id':cid,'name':'我的网关','short':'gw','color':'#123456','type':'openai','base_url':'http://127.0.0.1:8799/v1','api_key':'sk-gw-1234567890','models':['mock-model'],'requires_key':True,'token_field':'max_completion_tokens','clear_key':False}); assert r['ok'], r
assert r['provider']['name']=='我的网关' and r['provider']['short']=='GW', r['provider']
# chat stream deepseek
out=call('chat_completion', {'provider':'deepseek','model':'deepseek-flash','messages':[{'role':'user','content':'hi'}]}); assert isinstance(out,str) and '"type":"done"' in out and 'Hello ' in out, out[:500]
print('deepseek events:', out.count('data:'), 'ok')
st=json.load(open('/tmp/astra-mock-state.json')); print('upstream path:', st['path'], 'auth:', st['headers'].get('authorization','')[:14], 'stream:', st['body'].get('stream'))
assert st['path']=='/v1/chat/completions' and st['body']['model']=='deepseek-flash' and st['body'].get('stream') is True
# claude
out=call('chat_completion', {'provider':'claude','model':'claude-sonnet-5-6','messages':[{'role':'user','content':'hi'},{'role':'assistant','content':'yo'},{'role':'user','content':'again'}]}); assert '"type":"done"' in out and '"type":"reasoning"' in out, out[:600]
st=json.load(open('/tmp/astra-mock-state.json')); print('anthropic path:', st['path'], 'x-api-key:', bool(st['headers'].get('x-api-key')), 'version:', st['headers'].get('anthropic-version'), 'stream:', st['body'].get('stream'), 'system' in st['body'])
assert st['path']=='/v1/messages'; assert 'temperature' not in st['body']
# gemini
out=call('chat_completion', {'provider':'gemini','model':'gemini-4-neon','messages':[{'role':'user','content':'hi'}]}); assert '"type":"done"' in out and 'mock' in out and 'reasoning' in out, out[:600]
st=json.load(open('/tmp/astra-mock-state.json')); print('gemini path:', st['path'], 'goog key:', st['headers'].get('x-goog-api-key')[:5])
assert 'streamGenerateContent?alt=sse' in st['path']
# custom
out=call('chat_completion', {'provider':cid,'model':'mock-model','messages':[{'role':'user','content':'hi'}]}); assert '"type":"done"' in out, out[:300]
st=json.load(open('/tmp/astra-mock-state.json')); assert 'max_completion_tokens' in st['body'] and st['body'].get('temperature')==0.7, st['body']
# upstream error 401 message redaction
out=call('chat_completion', {'provider':'deepseek','model':'deepseek-flash','messages':[{'role':'user','content':'FAIL401'}]}); assert '认证失败' in out and 'sk-s' not in out.replace('sk-s***',''), out
print('error event:', out.strip()[-160:])
# validation
r=call('chat_completion', {'provider':'openai','model':'x','messages':[{'role':'user','content':'hi'}]}); assert r['ok'] is False and r['code']=='api_key_required', r
r=call('save_provider', {'id':'deepseek','base_url':'ftp://x'}); assert r['ok'] is False, r
r=call('create_provider'); assert r['ok'] is False
# csrf
old=csrf; csrf='bad'; r=call('chat_clear', {}); assert r['ok'] is False and r['code']=='csrf_failed', r; csrf=old
# chats save/list/get/delete/rename
r=call('chat_save', {'id':'chat-1234567890abcdef','provider':'deepseek','model':'deepseek-flash','messages':[{'role':'user','content':'帮我写一个标题很长很长很长很长很长很长很长很长很长很长很长的邮件标题测试','ts':1},{'role':'assistant','content':'好的','reasoning':'思考','provider':'deepseek','model':'deepseek-flash','ts':2}]}); assert r['ok'], r
assert r['chat']['title'].startswith('帮我写'), r['chat']['title']
r=call('chats'); assert r['ok'] and len(r['chats'])==1 and r['chats'][0]['message_count']==2, r
r=call('chat', None) if False else None
import urllib.request as u
req=u.Request(BASE+'chat&id=chat-1234567890abcdef')
r=json.loads(op.open(req).read()); assert r['ok'] and r['chat']['messages'][1]['reasoning']=='思考'
r=call('chat_rename', {'id':'chat-1234567890abcdef','title':'新标题'}); assert r['ok'] and r['chat']['title']=='新标题', r
r=call('chat_delete', {'id':'chat-1234567890abcdef'}); assert r['ok']
r=call('chat', None) if False else None
try: op.open(u.Request(BASE+'chat&id=chat-1234567890abcdef'))
except u.HTTPError as e: assert e.code==404
# theme
r=call('save_theme', {'mode':'dark','accent':'#12abef'}); assert r['ok'] and r['theme']=={'mode':'dark','accent':'#12abef'}, r
r=call('save_theme', {'mode':'x','accent':'zzz'}); assert r['ok'] is False
# chat settings
r=call('save_chat_settings', {'default_provider':'claude','default_model':'claude-sonnet-5-6','system_prompt':'be nice','temperature':1.2,'max_tokens':4096}); assert r['ok'], r
r=call('save_chat_settings', {'default_provider':'deepseek','max_tokens':10}); assert r['ok'] is False
# password
r=call('set_password', {'current':'','new':'secret123'}); assert r['ok'] and r['protected'] is True, r
# The current browser session stays signed in after enabling the password.
r=call('chats'); assert r['ok'] is True, r
# A fresh visitor without a session must be blocked.
fresh=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
try:
    fresh.open(BASE+'chats'); raise AssertionError('fresh visitor should be blocked')
except urllib.error.HTTPError as e:
    body=json.loads(e.read()); assert e.code==401 and body['code']=='auth_required', body
# Changing the password requires the current password, even for a signed-in session.
r=call('set_password', {'current':'wrong-password','new':'secret456'}); assert r['ok'] is False
r=call('set_password', {'current':'secret123','new':'secret456'}); assert r['ok'] is True and r['protected'] is True, r
r=call('set_password', {'current':'secret456','new':''}); assert r['ok'] and r['protected'] is False, r
r=call('chats'); assert r['ok'], r
# After the password is cleared, a fresh visitor can access again.
assert fresh.open(BASE+'chats').status == 200
# delete custom
r=call('delete_provider', {'id':cid}); assert r['ok']
r=call('delete_provider', {'id':'deepseek'}); assert r['ok'] is False
# clear
r=call('chat_clear', {}); assert r['ok']
print('ALL TESTS PASSED')
