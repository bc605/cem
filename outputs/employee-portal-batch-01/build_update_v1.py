from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import calendar, html, json, math

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent
OUT.mkdir(parents=True, exist_ok=True)
(OUT / 'screens').mkdir(exist_ok=True)
for stale in (OUT / 'screens').glob('*'):
    if stale.suffix.lower() in {'.png', '.svg'}:
        stale.unlink()
FONT = 'C:/Windows/Fonts/NotoSansTC-VF.ttf'
C = dict(ink='#16161D', bg='#F4F4F7', white='#FFFFFF', border='#E5E5EC', muted='#666675', primary='#5752DA', tint='#EEEDFF', green='#16734A', greenbg='#EAF7EF', orange='#985A10', orangebg='#FFF4DF', red='#B83545', redbg='#FFF0F2')
S=2
fonts={}
def font(size,bold=False):
    key=(size,bold)
    if key not in fonts:
        f=ImageFont.truetype(FONT,int(size*S))
        try: f.set_variation_by_axes([700 if bold else 400])
        except Exception: pass
        fonts[key]=f
    return fonts[key]
def width(s,size=16,bold=False): return font(size,bold).getlength(s)/S
def wrap(s,size,w,bold=False):
    out=[]
    for line in s.split('\n'):
        current=''
        for c in line:
            if width(current+c,size,bold)>w and current:
                out.append(current);current=c
            else:current+=c
        out.append(current)
    return out

class Canvas:
    def __init__(self,w=390,h=900):
        self.w=w;self.h=h;self.im=Image.new('RGB',(w*S,h*S),C['bg']);self.d=ImageDraw.Draw(self.im);self.parts=[];self.hot=[];self.text_bounds=[]
        self.rect(0,0,w,h,C['bg'],0)
    def rect(self,x,y,w,h,fill,r=0,stroke=None):
        self.d.rounded_rectangle((x*S,y*S,(x+w)*S,(y+h)*S),radius=r*S,fill=fill,outline=stroke,width=S)
        self.parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}"'+(f' stroke="{stroke}"' if stroke else '')+'/>')
    def line(self,pts,color,sw=1.8):
        self.d.line([(x*S,y*S) for x,y in pts],fill=color,width=round(sw*S),joint='curve')
        self.parts.append('<polyline points="'+' '.join(f'{x},{y}' for x,y in pts)+f'" fill="none" stroke="{color}" stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round"/>')
    def circle(self,x,y,r,fill,stroke=None,sw=1.8):
        self.d.ellipse(((x-r)*S,(y-r)*S,(x+r)*S,(y+r)*S),fill=fill,outline=stroke,width=round(sw*S))
        self.parts.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fill or "none"}"'+(f' stroke="{stroke}" stroke-width="{sw}"' if stroke else '')+'/>')
    def text(self,x,y,s,size=16,color=None,bold=False,w=None,line=None):
        color=color or C['ink'];line=line or round(size*1.55)
        lines=wrap(s,size,w,bold) if w else s.split('\n')
        for i,t in enumerate(lines):
            yy=y+i*line
            # Matching top-aligned text in SVG and PNG, with Noto Sans TC used in both.
            self.d.text((x*S,yy*S),t,font=font(size,bold),fill=color,anchor='lt')
            self.parts.append(f'<text x="{x}" y="{yy}" font-family="Noto Sans TC" font-size="{size}" font-weight="{700 if bold else 400}" fill="{color}" dominant-baseline="text-before-edge">{html.escape(t)}</text>')
            self.text_bounds.append((x,yy,x+width(t,size,bold),yy+line,t))
        return len(lines)*line
    def icon(self,name,x,y,color=None,size=22):
        col=color or C['ink'];k=size/24
        def p(a):return [(x+xx*k,y+yy*k) for xx,yy in a]
        def l(a):self.line(p(a),col,1.8)
        if name=='clock': self.circle(x+12*k,y+12*k,9*k,None,col);l([(12,6),(12,12),(16,14)])
        elif name=='check': l([(5,12),(10,17),(20,6)])
        elif name=='arrow': l([(5,12),(19,12)]);l([(14,7),(19,12),(14,17)])
        elif name=='back':l([(15,5),(8,12),(15,19)])
        elif name=='home':l([(3,11),(12,3),(21,11)]);l([(5,10),(5,21),(10,21),(10,15),(14,15),(14,21),(19,21),(19,10)])
        elif name=='calendar':self.rect(x+4*k,y+5*k,16*k,16*k,'none' if False else C['white'],3, col);l([(4,10),(20,10)]);l([(8,2),(8,7)]);l([(16,2),(16,7)])
        elif name=='file':l([(6,3),(15,3),(19,7),(19,21),(5,21),(5,3),(6,3)]);l([(9,11),(15,11)]);l([(9,15),(15,15)])
        elif name=='bell':l([(5,17),(7,14),(7,9),(9,5),(15,5),(17,9),(17,14),(19,17),(5,17)]);l([(10,21),(14,21)])
        elif name=='user':self.circle(x+12*k,y+7*k,4*k,None,col);l([(4,21),(5,17),(9,14),(15,14),(19,17),(20,21)])
        elif name=='pin':self.circle(x+12*k,y+9*k,5*k,None,col);l([(7,10),(8,14),(12,21),(16,14),(17,10)])
        elif name=='wifi':l([(3,8),(7,5),(12,4),(17,5),(21,8)]);l([(6,12),(9,10),(15,10),(18,12)]);l([(9,16),(12,14),(15,16)]);self.circle(x+12*k,y+20*k,1*k,col)
        elif name=='lock':self.rect(x+5*k,y+10*k,14*k,11*k,C['white'],3,col);l([(8,10),(8,6),(10,3),(14,3),(16,6),(16,10)])
        elif name=='alert':self.circle(x+12*k,y+12*k,9*k,None,col);l([(12,6),(12,13)]);self.circle(x+12*k,y+17*k,0.8*k,col)
        elif name=='refresh':l([(20,8),(17,4),(10,3),(5,7),(3,12),(5,18),(10,21),(17,20),(20,16)]);l([(20,3),(20,8),(15,8)])
    def pill(self,x,y,s,tone='tint'):
        pairs={'tint':('tint','primary'),'green':('greenbg','green'),'orange':('orangebg','orange'),'red':('redbg','red'),'gray':('bg','muted')}
        bg,fg=pairs[tone];ww=width(s,12,True)+20;self.rect(x,y,ww,26,C[bg],13);self.text(x+10,y+3,s,12,C[fg],True);return ww
    def card(self,x,y,w,h,bg='white'):
        self.rect(x,y+3,w,h,'#EDEDF1',24);self.rect(x,y,w,h,C.get(bg,bg),24)
    def button(self,y,label,target=None,secondary=False,disabled=False,x=24,w=342):
        bg='border' if disabled else ('tint' if secondary else 'primary');fg='muted' if disabled else ('primary' if secondary else 'white')
        self.rect(x,y,w,52,C[bg],14);self.text(x+(w-width(label,16,True))/2,y+13,label,16,C[fg],True)
        if target:self.hot.append(dict(x=x,y=y,w=w,h=52,label=label,target=target))
    def header(self,title,sub,time='18:03',back='H01'):
        self.rect(0,0,390,162,C['ink'],0)
        self.text(24,15,time,14,C['white'],True);self.line([(305,28),(305,24),(311,24),(311,20),(317,20),(317,16)],C['white'],2);self.rect(332,17,22,11,C['white'],3);self.rect(356,20,2,5,C['white'],1)
        if back:
            self.icon('back',20,62,C['white']);self.hot.append(dict(x=12,y=50,w=44,h=44,label='返回',target=back));xx=57
        else:xx=24
        self.text(xx,57,title,24,C['white'],True);self.text(24,105,sub,14,'#CECEDB',w=342)
    def nav(self,scheduled=False):
        self.rect(0,820,390,80,C['white'],0)
        for i,(name,ic) in enumerate([('首頁','home'),('班表','calendar'),('申請','file'),('通知','bell'),('我的','user')]):
            x=15+i*76;col=C['primary'] if i==0 else C['muted']
            if i==0:self.rect(x+10,826,42,30,C['tint'],15)
            self.icon(ic,x+21,830,col,20);self.text(x+16,858,name,14,col,i==0)
            if i==1 and scheduled:self.hot.append(dict(x=x,y=820,w=62,h=68,label='查看下月排休',target='S01'))
            if i==2:self.hot.append(dict(x=x,y=820,w=62,h=68,label='開啟請假申請',target='L01'))
        self.rect(138,889,114,4,C['ink'],2)
    def notice(self,y,title,body,tone='green',h=None):
        bg={'green':'greenbg','orange':'orangebg','red':'redbg','tint':'tint'}[tone];fg={'tint':'primary'}.get(tone,tone)
        ls=wrap(body,14,278);h=h or 64+len(ls)*22
        self.rect(24,y,342,h,C[bg],20);self.icon('check' if tone=='green' else 'alert',40,y+18,C[fg],20);self.text(68,y+16,title,16,C[fg],True,w=282);self.text(40,y+49,body,14,C[fg],w=310,line=22)
        return y+h
    def save(self,id,title):
        svg=f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.w}" height="{self.h}" viewBox="0 0 {self.w} {self.h}" role="img"><title>{html.escape(title)}</title>'+''.join(self.parts)+'</svg>'
        (OUT/'screens'/f'{id}.svg').write_text(svg,encoding='utf-8');self.im.save(OUT/'screens'/f'{id}.png')
        bad=[b for b in self.text_bounds if b[0]<0 or b[2]>self.w+1 or b[3]>self.h]
        if bad:raise ValueError((id,'text overflow',bad))

screens=[]
def add(id,title,c,category,notes,decisions=None):
    c.save(id,title);screens.append(dict(id=id,title=title,category=category,notes=notes,decisions=decisions or [],hotspots=c.hot))

def home(id='H01',mode='physical',stage='working'):
    c=Canvas();remote=mode=='remote';name='品妤' if remote else '書妍';time='09:28' if remote else ('17:58' if stage=='working' else '18:03')
    c.header(f'{"早安" if remote else "辛苦了"}，{name}',f'9 月 7 日，星期一 · {"SEO 遠端固定班" if remote else "行政固定日班"}',time,None)
    c.circle(344,78,22,C['primary']);c.text(333,65,name[-1],20,C['white'],True)
    c.card(16,148,358,656)
    # Date ribbon
    for i,(day,date) in enumerate(zip(['一','二','三','四','五','六','日'],range(7,14))):
        xx=29+i*48
        if i==0:c.rect(xx,164,44,62,C['ink'],14)
        c.text(xx+15,170,day,12,C['white'] if i==0 else C['muted']);c.text(xx+12,191,str(date).zfill(2),16,C['white'] if i==0 else C['ink'],True)
    c.text(36,248,'今日出勤',16,bold=True);c.pill(245,244,'遠端辦公' if remote else '總公司','tint')
    c.text(36,280,time,44,bold=True);c.text(188,304,'準備開始' if remote else ('上班中' if stage=='working' else '已下班'),16,C['muted'])
    c.icon('clock',36,346,C['muted'],18);c.text(62,341,'09:30–18:30' if remote else '09:00–18:00',14,C['muted'])
    c.icon('wifi' if remote else 'pin',214,346,C['primary'],18);c.text(240,341,'遠端驗證' if remote else 'GPS 已通過',14,C['muted'])
    if stage=='pending':c.button(382,'繼續填寫工作日誌','R01',x=36,w=318)
    elif stage=='done':c.button(382,'今日流程已完成',disabled=True,x=36,w=318)
    else:c.button(382,'上班打卡' if remote else '下班打卡','C02' if remote else 'C01',x=36,w=318)
    labels=[('上班','尚未打卡' if remote else '08:58'),('下班','18:03' if stage in ['pending','done'] else '尚未打卡'),('工作日誌','已送出' if stage=='done' else ('待補交' if stage=='pending' else '下班後填'))]
    for i,(la,val) in enumerate(labels):
        xx=36+i*107;c.circle(xx+9,468,8,C['greenbg'] if (i==0 and not remote) or stage=='done' or (i==1 and stage=='pending') else C['bg']);c.text(xx+24,457,la,14,C['muted']);c.text(xx,487,val,14,C['orange'] if stage=='pending' and i==2 else C['ink'],True)
    c.line([(36,525),(354,525)],C['border'],1)
    for i,(la,ic) in enumerate([('請假','calendar'),('補打卡','clock')]):
        xx=36+i*165;c.rect(xx,541,153,63,C['bg'],16);c.icon(ic,xx+25,559,C['muted'],19);c.text(xx+58,558,la,14,C['muted'])
        c.hot.append(dict(x=xx,y=541,w=153,h=63,label=la,target='L01' if i==0 else 'B01'))
    c.text(36,617,'出勤制度：非排班制 · 依值班自動排定',12,C['muted'])
    c.text(36,649,'待辦與通知',16,bold=True)
    c.circle(44,690,4,C['orange'] if stage=='pending' else C['primary']);c.text(58,676,'工作日誌尚未送出，請稍後補交' if stage=='pending' else '8 月薪資單已發布',14,w=284)
    c.text(36,723,'假期餘額',14,C['muted']);c.text(36,754,'特休  48 h',20,bold=True);c.text(219,754,'補休  6 h',20,bold=True)
    c.nav();return c

def schedule_home(stage='working'):
    current_time='16:18' if stage=='working' else '16:31'
    c=Canvas();c.header('辛苦了，建翔','9 月 17 日，星期四 · 客服排班值班',current_time,None)
    c.circle(344,78,22,C['primary']);c.text(333,65,'翔',20,C['white'],True)
    c.card(16,148,358,656)
    c.text(36,174,'今日班表',16,bold=True);c.pill(250,169,'排班制','tint')
    c.text(36,210,'早班',30,bold=True);c.text(36,253,'08:00–16:30 · 總公司',14,C['muted'])
    c.text(36,282,'今日出勤',14,C['muted']);c.text(36,307,'16:18' if stage=='working' else '16:31',34,bold=True);c.text(164,323,'上班中' if stage=='working' else '已下班',15,C['muted'])
    if stage=='working':c.button(354,'下班打卡','C04',x=36,w=318)
    elif stage=='pending':c.button(354,'繼續填寫工作日誌','R06',x=36,w=318)
    else:c.button(354,'今日流程已完成',disabled=True,x=36,w=318)
    labels=[('上班','07:58'),('下班','16:31' if stage!='working' else '尚未打卡'),('工作日誌','已送出' if stage=='done' else ('待補交' if stage=='pending' else '下班後填'))]
    for i,(la,val) in enumerate(labels):
        xx=36+i*107;c.circle(xx+9,438,8,C['greenbg'] if i==0 or stage=='done' or (i==1 and stage=='pending') else C['bg']);c.text(xx+24,427,la,14,C['muted']);c.text(xx,457,val,14,C['orange'] if stage=='pending' and i==2 else C['ink'],True)
    c.line([(36,494),(354,494)],C['border'],1)
    c.rect(36,512,318,76,C['tint'],18);c.text(54,526,'下月排休申請',15,C['primary'],True);c.text(54,553,'10 月應休 8 天 · 已選 5 · 尚缺 3',13,C['primary']);c.hot.append(dict(x=36,y=512,w=318,h=76,label='查看下月排休草稿',target='S01'))
    c.text(36,601,'排休只安排休息日，不扣特休或改變上班時段。',12,C['muted'],w=318)
    c.line([(36,630),(354,630)],C['border'],1)
    c.rect(36,648,153,58,C['bg'],16);c.icon('calendar',54,663,C['muted'],19);c.text(84,662,'請假',14,C['muted']);c.hot.append(dict(x=36,y=648,w=153,h=58,label='請假',target='L01'))
    c.rect(201,648,153,58,C['bg'],16);c.icon('clock',219,663,C['muted'],19);c.text(249,662,'補打卡',14,C['muted']);c.hot.append(dict(x=201,y=648,w=153,h=58,label='補打卡',target='B01'))
    c.circle(44,742,4,C['orange'] if stage=='pending' else C['primary']);c.text(58,728,'工作日誌待補交' if stage=='pending' else ('今日打卡與日誌皆完成' if stage=='done' else '排休草稿尚缺 3 天'),13,w=284)
    c.nav(scheduled=True);return c

def scheduled_clockout():
    c=Canvas();c.header('確認下班打卡','客服排班值班 · 先保存打卡再填日誌','16:31','H06')
    c.card(24,182,342,294);c.pill(44,204,'排班制');c.text(44,247,'16:31:12',40,bold=True);c.text(44,302,'系統時間 · 不可編輯',14,C['muted'])
    for yy,l,r in [(351,'工作日期','2026 / 09 / 17'),(391,'當日值班','客服排班值班'),(431,'預定時間','08:00–16:30')]:
        c.text(44,yy,l,14,C['muted']);c.text(156,yy,r,14,bold=True)
    c.notice(496,'總公司 · GPS 驗證通過','符合本人當日排班的打卡地點與有效時間。')
    c.text(28,642,'確認後先保存下班卡，再開啟工作日誌。',14,C['muted'],w=334)
    c.button(690,'確認下班打卡','H07');c.button(756,'取消','H06',True)
    c.text(82,852,'排休狀態不影響今日打卡流程',12,C['muted']);return c

def detail(id,remote=False):
    c=Canvas();c.header('確認上班打卡' if remote else '確認下班打卡','確認值班與驗證結果後送出','09:31' if remote else '18:03','H02' if remote else 'H01')
    c.card(24,182,342,294);c.pill(44,204,'遠端辦公' if remote else '實體辦公');c.text(44,247,'09:31:08' if remote else '18:03:12',40,bold=True);c.text(44,302,'系統時間 · 不可編輯',14,C['muted'])
    for yy,l,r in [(351,'工作日期','2026 / 09 / 07'),(391,'當日值班','SEO 遠端固定班' if remote else '行政固定日班'),(431,'預定時間','09:30–18:30' if remote else '09:00–18:00')]:
        c.text(44,yy,l,14,C['muted']);c.text(156,yy,r,14,bold=True)
    c.notice(496,'遠端驗證通過' if remote else '總公司 · GPS 驗證通過','已符合此值班允許的遠端驗證條件。' if remote else '目前位置在有效範圍內，可進行打卡。')
    c.text(28,642,'送出後將保存原始打卡紀錄。','Body' if False else 14,C['muted'],w=334)
    c.button(690,'確認上班打卡' if remote else '確認下班打卡','C03' if remote else 'R01');c.button(756,'取消','H02' if remote else 'H01',True)
    c.text(95,852,'已保存的原始時間不可編輯',12,C['muted']);return c

def report(stage='editing',scheduled=False):
    back='H07' if scheduled else 'H03'; fail='R07' if scheduled else 'R02'; success='R08' if scheduled else 'R03'; clock='16:31' if scheduled else '18:03'
    c=Canvas();c.header('今日工作日誌','2026 / 09 / 17 · 客服排班值班' if scheduled else '2026 / 09 / 07 · 行政固定日班',clock,back)
    c.notice(174,f'下班打卡已保存 · {clock}','日誌送出失敗也不會變更已保存的下班卡。',h=82)
    if stage=='failed':
        c.notice(270,'工作日誌尚未送出','網路中斷；三個欄位與附件都已保留。','red',92)
        c.text(24,378,'已完成工作 *',15,bold=True);c.rect(24,406,342,70,C['white'],14,C['border']);c.text(40,420,'完成辦公用品盤點，送出採購申請。',14,w=310)
        c.text(24,494,'遇到問題',15,bold=True);c.text(202,494,'下一步',15,bold=True)
        c.rect(24,522,164,64,C['white'],14,C['border']);c.text(38,532,'採購品項仍待\n主管確認',13,C['ink'],w=136,line=20)
        c.rect(202,522,164,64,C['white'],14,C['border']);c.text(216,532,'明日追蹤核准\n與交貨日期',13,C['ink'],w=136,line=20)
        c.text(24,604,'附件',15,bold=True);c.rect(24,630,342,56,C['white'],14,C['border']);c.icon('file',40,647,C['primary'],20);c.text(72,641,'盤點照片.jpg',14,bold=True);c.text(72,663,'1.8 MB · 已保留',12,C['muted'])
        c.button(714,'重試送出工作日誌',success);c.button(776,'返回首頁，稍後處理',back,True)
        c.text(52,842,'只重試工作日誌，不會再次送出下班卡',12,C['muted']);return c
    y=274
    c.text(24,y,'已完成工作 *',15,bold=True);y+=30
    c.rect(24,y,342,88,C['white'],14,C['red'] if stage=='required' else C['border'])
    body='請填寫今天完成的工作' if stage=='required' else '完成辦公用品盤點，送出採購申請。'
    c.text(40,y+14,body,14,C['muted'] if stage=='required' else C['ink'],w=310)
    if stage=='required':c.text(24,y+94,'請填寫已完成工作',12,C['red'])
    y+=118
    c.text(24,y,'遇到問題',15,bold=True);c.text(202,y,'下一步',15,bold=True);y+=28
    c.rect(24,y,164,72,C['white'],14,C['border']);c.text(38,y+12,'採購品項仍待\n主管確認',13,C['ink'],w=136,line=20)
    c.rect(202,y,164,72,C['white'],14,C['border']);c.text(216,y+12,'明日追蹤核准\n與交貨日期',13,C['ink'],w=136,line=20)
    y+=94;c.text(24,y,'附件',15,bold=True);y+=28
    c.rect(24,y,342,56,C['white'],14,C['border']);c.icon('file',40,y+17,C['primary'],20);c.text(72,y+11,'盤點照片.jpg',14,bold=True);c.text(72,y+33,'1.8 MB · 已上傳',12,C['muted'])
    c.hot.append(dict(x=24,y=y,w=342,h=56,label='查看附件失敗狀態',target='W03'))
    c.button(680,'送出工作日誌',fail if stage!='required' else ('R06' if scheduled else 'R01'));c.button(746,'返回首頁，稍後填寫',back,True)
    c.text(82,814,'工作日期與值班依下班卡帶入',12,C['muted']);return c

def result(title,subtitle,big,body,button,target,back='H03',extra=None,time='18:03'):
    c=Canvas();c.header(title,subtitle,time,back);c.card(24,190,342,400);c.circle(195,259,36,C['greenbg']);c.icon('check',177,241,C['green'],36);c.text(44,324,big,28,bold=True,w=302);c.text(44,381,body,16,C['muted'],w=302)
    if extra:c.pill(44,523,extra,'green')
    c.button(656,button,target);c.text(52,746,'原始打卡與工作日誌分開保存',14,C['muted']);return c

def exception(title,subtitle,message,body,action,target,secondary='返回首頁',tone='red',reason=None):
    c=Canvas();c.header(title,subtitle);c.card(24,184,342,202);c.icon('pin',44,209,C['muted'],22);c.text(76,207,'總公司 · 行政固定日班',16,bold=True);c.text(44,255,'18:03',40,bold=True);c.text(44,322,'2026 / 09 / 07 · 下班打卡',14,C['muted'])
    c.notice(408,message,body,tone)
    if reason:
        c.text(24,588,'異常原因 *',16,bold=True);c.rect(24,622,342,56,C['white'],14,C['border']);c.text(40,637,reason,14,w=310)
    else:c.text(24,600,'請依提示完成驗證，或提出補打卡申請。',14,C['muted'],w=342)
    c.button(710,action,target,disabled=target is None);c.button(778,secondary,'H01',True);return c

def rest_calendar(stage='partial'):
    selected_map={'blank':set(),'partial':{3,7,12,18,25},'full':{3,7,12,18,25,27,29,30},'cleared':set()}
    selected=selected_map[stage];count=len(selected);remaining=8-count
    c=Canvas();c.header('申請 10 月排休','排班制 · 靜態狀態切換，不處理真實資料','09:28','H06')
    c.card(24,178,342,88);c.text(42,194,'2026 年 10 月',18,bold=True);c.text(42,225,'應休 8 天',14,C['muted']);c.text(148,225,f'已選 {count} 天',14,C['green'] if count else C['muted'],True);c.text(262,225,f'尚缺 {remaining} 天',14,C['primary'],True)
    c.text(24,282,'選擇休息日期',16,bold=True);c.pill(250,278,'國定假日另計','orange')
    days=['一','二','三','四','五','六','日']
    for i,d in enumerate(days):c.text(38+i*48,316,d,12,C['muted'])
    holidays={10}
    weeks=calendar.monthcalendar(2026,10)
    for row,week in enumerate(weeks):
        for col,day in enumerate(week):
            if not day:continue
            x=28+col*48;y=345+row*52
            if day in selected:c.rect(x,y,38,38,C['primary'],12);fg=C['white']
            elif day in holidays:c.rect(x,y,38,38,C['orangebg'],12);fg=C['orange']
            else:c.rect(x,y,38,38,C['white'],12,C['border']);fg=C['ink']
            c.text(x+(38-width(str(day),14,day in selected))/2,y+8,str(day),14,fg,day in selected)
    if stage=='cleared':
        c.notice(620,'已清除全部選取','目前 0 天；送出按鈕已停用，可重新開始選擇。','tint',82)
        c.button(726,'重新開始選擇','S00');c.button(792,'尚缺 8 天，無法送出',disabled=True)
    else:
        c.rect(24,620,342,82,C['white'],16,C['border']);c.text(40,634,'規則來源',12,C['muted']);c.text(40,656,'客服排班值班 · 休息日排班規則',14,bold=True);c.text(40,680,'靜態走查請用下方按鈕切換選取狀態',12,C['primary'])
        if stage=='blank':
            c.button(726,'載入 5 天草稿示範','S01');c.button(792,'尚缺 8 天，無法送出',disabled=True)
        elif stage=='partial':
            c.button(726,'補選剩餘 3 天（靜態示範）','S05');c.button(792,'清除選取','S06',True)
        else:
            c.button(726,'送出 8 天排休申請','S02');c.button(792,'清除選取','S06',True)
    return c

def correction_form():
    c=Canvas();c.header('補打卡申請','完全漏卡或驗證失敗皆可提出','18:06','H01')
    c.notice(174,'原始事件保持不變','補卡申請與核定結果會另行保存。','tint',78)
    c.text(24,270,'工作日期',13,C['muted']);c.text(205,270,'卡別',13,C['muted'])
    c.rect(24,294,164,52,C['white'],13,C['border']);c.text(40,308,'2026 / 09 / 07',14,bold=True)
    c.rect(202,294,164,52,C['white'],13,C['border']);c.text(218,308,'下班卡',14,bold=True)
    c.text(24,364,'申請時間',13,C['muted']);c.rect(24,388,342,52,C['white'],13,C['border']);c.text(40,402,'18:06',16,bold=True)
    c.text(24,458,'原因 *',13,C['muted']);c.rect(24,482,342,74,C['white'],13,C['border']);c.text(40,496,'外出辦理公司交付事項，返回時已超出允許範圍。',14,w=310,line=21)
    c.text(24,574,'附件',13,C['muted']);c.rect(24,598,342,56,C['white'],13,C['border']);c.icon('file',40,615,C['primary'],20);c.text(72,609,'外出證明.pdf',14,bold=True);c.text(72,631,'860 KB · 已上傳',12,C['muted'])
    c.notice(670,'本月補卡次數 1 / 3','送出後為待審核；補卡不會自動取消真實遲到。','orange',82)
    c.button(772,'送出補打卡申請','B02')
    c.text(53,842,'資料依工作日期的有效值班規則檢核',12,C['muted']);return c

def request_status(kind='correction',status='pending'):
    c=Canvas();titles={'correction':'補打卡申請','rest':'排休申請','leave':'請假申請'};title=titles[kind]
    label={'pending':'待審核','approved':'已核准','rejected':'已退回'}[status]
    tone={'pending':'orange','approved':'green','rejected':'red'}[status]
    c.header(f'{title} · {label}','申請狀態與處理結果','18:08','H06' if kind=='rest' else 'H01')
    c.notice(182,label,{'pending':'申請已送出，正式結果須經管理端審核。','approved':'審核完成，已寫入本人紀錄。','rejected':'請依處理意見修正後重新申請。'}[status],tone,92)
    c.card(24,294,342,300);c.text(44,316,'申請摘要',16,bold=True)
    if kind=='correction':
        rows=[('申請編號','BC-20260907-01'),('工作日期','2026 / 09 / 07'),('卡別／時間','下班卡 · 18:06'),('原始事件','未建立；驗證超出範圍'),('本月次數','1 / 3')]
    elif kind=='rest':
        rows=[('申請月份','2026 年 10 月'),('排休日期','03、07、12、18、25、27、29、30'),('應休／已選','8 天 / 8 天'),('特休額度','不扣除'),('規則來源','客服排班值班')]
    else:
        rows=[('假別','特別休假'),('期間','09 / 21 09:00–18:00'),('申請時數','8 小時'),('額度預覽','48 h → 40 h'),('附件','未要求')]
    for i,(l,v) in enumerate(rows):
        yy=358+i*42;c.text(44,yy,l,13,C['muted']);c.text(142,yy,v,13,bold=True,w=194)
    if status=='approved':
        c.rect(24,616,342,94,C['greenbg'],18);c.text(44,632,'處理意見',13,C['green']);c.text(44,656,'資料完整，核准。',15,C['green'],True);c.text(44,682,'2026 / 09 / 08 10:20',12,C['green'])
    elif status=='rejected':
        c.rect(24,616,342,94,C['redbg'],18);c.text(44,632,'退回原因',13,C['red']);c.text(44,656,'請補上可辨識日期的證明附件。',14,C['red'],True,w=302);c.text(44,682,'可修正後重新申請',12,C['red'])
    else:
        c.rect(24,616,342,82,C['orangebg'],18);c.text(44,632,'下一步',13,C['orange']);c.text(44,656,'可在申請紀錄查看審核結果。',14,C['orange'],True)
    target={'pending':{'correction':'B03','rest':'S03','leave':'L03'},'approved':{'correction':'B04','rest':'S04','leave':'L04'},'rejected':{'correction':'B01','rest':'S01','leave':'L01'}}[status][kind]
    label2={'pending':'查看核准結果','approved':'查看退回範例','rejected':'修改並重新申請'}[status]
    c.button(744,label2,target);c.button(810,'返回首頁','H06' if kind=='rest' else 'H01',True);return c

def leave_form():
    c=Canvas();c.header('請假申請','一般請假與排休分開處理','09:28','H01')
    c.notice(174,'特休可用 48 h','本次 8 h；送出前預覽剩餘 40 h。','tint',82)
    c.text(24,274,'假別',13,C['muted']);c.rect(24,298,342,52,C['white'],13,C['border']);c.text(40,312,'特別休假',15,bold=True)
    c.text(24,368,'請假期間',13,C['muted']);c.rect(24,392,342,68,C['white'],13,C['border']);c.text(40,405,'2026 / 09 / 21',14,bold=True);c.text(40,431,'09:00–18:00 · 共 8 小時',13,C['muted'])
    c.text(24,478,'原因 *',13,C['muted']);c.rect(24,502,342,62,C['white'],13,C['border']);c.text(40,517,'家庭行程',14)
    c.text(24,582,'職務代理人',13,C['muted']);c.text(202,582,'附件',13,C['muted'])
    c.rect(24,606,164,52,C['white'],13,C['border']);c.text(40,620,'陳品妤',14,bold=True)
    c.rect(202,606,164,52,C['white'],13,C['border']);c.text(218,620,'此假別免附件',13,C['muted'])
    c.rect(24,680,342,84,C['white'],16,C['border']);c.text(40,695,'額度與出勤預覽',14,bold=True);c.text(40,721,'核准後扣除 8 h，並在當日出勤標示特休。',13,C['muted'],w=310);c.text(40,744,'與正常班表重疊是計算依據，不會直接阻擋。',12,C['primary'])
    c.button(786,'送出請假申請','L02');c.text(76,852,'核准前不扣額度、不改寫出勤',12,C['muted']);return c

def worklog_info(kind):
    c=Canvas()
    if kind=='not-required':
        c.header('今日不需工作日誌','依工作日期的有效值班規則','18:03','H04');c.notice(190,'此值班未啟用工作日誌','下班卡已保存；今天不需建立工作日誌。','tint',108);c.card(24,326,342,178);c.text(44,348,'規則來源',14,C['muted']);c.text(44,378,'行政固定日班 v3',18,bold=True);c.text(44,416,'工作日期 2026 / 09 / 07',14,C['muted']);c.text(44,448,'需上傳工作日誌：否',14,C['primary'],True);c.button(620,'返回首頁','H04')
    elif kind=='attachment-failed':
        c.header('附件上傳失敗','工作日誌內容仍保留','18:03','R01');c.notice(190,'只有附件尚未完成','已完成工作、遇到問題與下一步都已保留。','red',104);c.card(24,320,342,162);c.icon('file',44,344,C['red'],24);c.text(84,340,'盤點照片.jpg',15,bold=True);c.text(84,368,'1.8 MB · 上傳中斷',13,C['red']);c.text(44,410,'可重新上傳或先移除附件。',14,C['muted']);c.button(610,'重新上傳附件','R01');c.button(676,'返回工作日誌','R01',True)
    else:
        c.header('工作日誌已存在','同一工作日不可重複送出','18:03','H04');c.notice(190,'已取回既有紀錄','本次沒有新增第二份工作日誌。','green',104);c.card(24,320,342,188);c.text(44,344,'2026 / 09 / 07',14,C['muted']);c.text(44,376,'行政固定日班',18,bold=True);c.text(44,414,'提交時間 18:08',14);c.text(44,444,'附件 1 份 · 可查看',14,C['muted']);c.button(620,'返回首頁','H04')
    return c

add('H01','首頁 · 實體固定班',home(), '首頁', ['固定出勤安排由本人工作日期的有效值班帶入。','非排班制不顯示排休入口；請假與補打卡可進入完整申請流程。','上班、下班與工作日誌為獨立狀態。'])
add('H02','首頁 · 遠端固定班',home('H02','remote'), '首頁',['遠端驗證方式由本人有效值班帶入；員工不可自行切換出勤制度或任選全公司打卡點。'])
add('H03','首頁 · 下班完成／工作日誌待補',home('H03',stage='pending'), '工作日誌',['18:03 下班卡已保存；日誌草稿、失敗與重試都不回滾下班卡。','續填只開啟工作日誌。'])
add('H04','首頁 · 今日流程完成',home('H04',stage='done'), '工作日誌',['工作日誌送出後只更新日誌節點，原始上下班卡不變。'])
add('H06','首頁 · 排班制員工／上班中',schedule_home(), '首頁',['排班制員工仍有當日上班、下班與工作日誌三個獨立狀態。','下月排休是附加入口，不取代今日打卡主流程。','員工不能自行切換排班／非排班制度。'])
add('H07','首頁 · 排班制／下班完成',schedule_home('pending'), '首頁',['16:31 下班卡已保存；只剩工作日誌待補。','排休草稿維持 5 天，不因打卡或日誌改變。'])
add('H08','首頁 · 排班制／今日完成',schedule_home('done'), '首頁',['上班、下班與工作日誌皆完成；排休草稿仍是獨立流程。'])
add('C01','確認下班 · GPS',detail('C01'), '打卡',['系統時間不可編輯；下班卡成功保存後才開啟工作日誌。','打卡點、方式與驗證結果須逐張原始卡保存。'])
add('C02','確認上班 · 遠端',detail('C02',True), '打卡',['遠端條件通過；只顯示本人有效值班允許的驗證方式。','確認後保存獨立的上班原始事件。'])
add('C03','上班打卡成功',result('上班打卡成功','遠端辦公 · SEO 遠端固定班','09:31:08','工作日期 2026 / 09 / 07\n遠端驗證通過\n事件摘要 CLK-…0931','查看上班中首頁','H05',back='H02',extra='原始紀錄已保存',time='09:31'), '打卡',['裝置時間與原始事件時間已統一；地點驗證與遲到判定仍分開。'])
add('C04','確認下班 · 排班制',scheduled_clockout(), '打卡',['排班制員工依本人 2026/09/17 有效值班完成下班打卡。','下班卡保存後回到 H07，再進入排班制工作日誌。'])

add('B01','補打卡 · 填寫申請',correction_form(), '補打卡',['可處理完全漏卡與驗證失敗；不要求必須先有原始事件。','工作日期、卡別、申請時間、原因、附件與本月次數皆可見。'])
add('B02','補打卡 · 待審核',request_status('correction','pending'), '補打卡',['送出後建立獨立申請，不覆寫原始事件。','待審核與核准／退回有獨立狀態。'])
add('B03','補打卡 · 已核准',request_status('correction','approved'), '補打卡',['核准產生獨立核定結果；仍保留原始缺卡或異常。'])
add('B04','補打卡 · 已退回',request_status('correction','rejected'), '補打卡',['退回顯示意見並可修正重送。'],['補卡額度按申請單或卡次、哪些狀態占額仍待制度決策；本稿只示範一致顯示 1 / 3。'])

add('S00','排休 · 空白起始',rest_calendar('blank'), '排休',['空白狀態為 0/8；未達應休日數時送出停用。','靜態走查可載入 5 天草稿。'],['國定假日是否另計每月應休天數仍待制度決策；畫面以「另計」草案示例。'])
add('S01','排休 · 已選 5 天草稿',rest_calendar('partial'), '排休',['從 H06 進入時維持已選 5 天、尚缺 3 天，前後資料一致。','排休只安排下月休息日，不扣特休，也不是選擇上班時段。'],['國定假日是否另計每月應休天數仍待制度決策；畫面以「另計」草案示例。'])
add('S05','排休 · 已選足額 8 天',rest_calendar('full'), '排休',['足額 8/8 後才開放送出申請。','送出前仍可清除全部選取。'],['國定假日是否另計每月應休天數仍待制度決策；畫面以「另計」草案示例。'])
add('S06','排休 · 清除後 0 天',rest_calendar('cleared'), '排休',['清除後為 0/8，送出按鈕停用。','重新開始會回到空白起始狀態，不以自我連結冒充清除。'])
add('S02','排休 · 待審核',request_status('rest','pending'), '排休',['多日排休作為同一申請送出；核准前不進正式安排。'])
add('S03','排休 · 已核准',request_status('rest','approved'), '排休',['核准後形成正式休息安排，並保留申請與決定。'])
add('S04','排休 · 已退回',request_status('rest','rejected'), '排休',['退回顯示意見並允許調整日期重新申請。'],['審核核准是否同時發布仍待制度決策；本稿以核准後寫入本人紀錄的草案呈現。'])

add('L01','請假 · 填寫申請',leave_form(), '請假',['一般請假獨立於排休，顯示額度與出勤影響預覽。','正常班表重疊是請假時數的計算依據，不會直接阻擋。'])
add('L02','請假 · 待審核',request_status('leave','pending'), '請假',['核准前不扣額度、不改寫當日出勤。'])
add('L03','請假 · 已核准',request_status('leave','approved'), '請假',['核准後扣除額度、寫入流水並更新當日出勤結果。'])
add('L04','請假 · 已退回',request_status('leave','rejected'), '請假',['退回顯示原因，修正後可重新申請。'])

add('R01','工作日誌 · 編輯中',report(), '工作日誌',['僅在下班卡已保存且有效值班要求日誌時開放。','已完成工作必填；遇到問題、下一步與附件同頁處理。','送出示範先進入網路失敗，再由重試前往成功。'])
add('R02','工作日誌 · 網路失敗',report('failed'), '工作日誌',['三個文字欄位與附件皆保留；只重試工作日誌。','18:03 下班卡維持成功。'])
add('R03','工作日誌 · 送出成功',result('工作日誌已送出','2026 / 09 / 07 · 行政固定日班','今天的工作已記錄','下班卡 18:03 · 已保存\n工作日誌 · 已送出\n同一工作日不會建立第二份。','返回首頁','H04',extra='兩筆獨立紀錄'), '工作日誌',['送出後首頁三節點各自完成；重複送出會取回既有紀錄。'])
add('R04','工作日誌 · 必填驗證',report('required'), '工作日誌',['已完成工作為空時不可送出；下班卡不受影響。'])
add('R05','工作日誌 · 草稿已儲存',result('工作日誌草稿已儲存','2026 / 09 / 07 · 行政固定日班','稍後可以繼續填寫','下班卡 18:03 · 已保存\n工作日誌仍為草稿，尚未正式送出。','返回首頁','H03',extra='尚未正式送出'), '工作日誌',['草稿與正式送出分開；下班卡維持成功。'])
add('R06','工作日誌 · 排班制編輯中',report(scheduled=True), '工作日誌',['排班制下班卡 16:31 已保存後開啟工作日誌。','四項內容與非排班制使用相同保存規則。'])
add('R07','工作日誌 · 排班制網路失敗',report('failed',True), '工作日誌',['排班制日誌送出失敗時保留三個欄位與附件。','16:31 下班卡不回滾。'])
add('R08','工作日誌 · 排班制送出成功',result('工作日誌已送出','2026 / 09 / 17 · 客服排班值班','今天的工作已記錄','下班卡 16:31 · 已保存\n工作日誌 · 已送出\n排休草稿仍維持 5 天。','返回排班首頁','H08',back='H07',extra='打卡與日誌獨立',time='16:31'), '工作日誌',['排班制今日主流程完成；排休草稿維持獨立狀態。'])
add('W02','工作日誌 · 此值班不需填寫',worklog_info('not-required'), '工作日誌',['未啟用需求時不能建立空日誌，並顯示規則來源與原因。'])
add('W03','工作日誌 · 附件失敗',worklog_info('attachment-failed'), '工作日誌',['附件失敗不清除三個文字欄位，也不回滾下班卡。'])
add('W04','工作日誌 · 重複送出',worklog_info('duplicate'), '工作日誌',['同一工作日已有紀錄時顯示既有結果，不新增第二份。'])

add('X01','定位權限未開啟',exception('開啟定位權限','尚未取得位置','需要位置才能驗證','定位僅用於確認是否位於本人值班允許的打卡範圍。','開啟定位，重新驗證','C01',tone='orange'), '例外',['按鈕只示範授權後狀態；不取得真實裝置定位。'])
add('X02','定位逾時',exception('暫時無法定位','GPS 訊號不穩定','定位已逾時','未取得可靠位置，尚未建立原始打卡。可重試或提出補打卡。','提出補打卡申請','B01',tone='orange'), '例外',['定位逾時與權限未開分開說明；補打卡可處理沒有原始事件。'])
add('X03','超出允許打卡範圍',exception('不在允許的打卡範圍','本人有效值班 · 總公司','本次無法直接打卡','目前位置未通過總公司驗證。本次未建立原始打卡。','提出補打卡申請','B01',tone='orange'), '例外',['超出範圍可直接進入完整補打卡表單；不以異常打卡取代審核。'])
add('X04','超出範圍 · 補卡引導',exception('地點驗證未通過','原始事件與申請分開','可提出補打卡','申請需指定工作日期、卡別、時間與原因，送出後等待審核。','填寫補打卡申請','B01',tone='orange',reason='外出辦理公司交付事項'), '例外',['原因會帶入申請表，正式核定結果另行保存。'])
add('X05','打卡 · 網路失敗／結果未知',exception('打卡結果尚待確認','連線中斷','尚未確認是否保存','先查詢同一原始事件，避免重複建立打卡。','重新連線並查詢','X07',tone='orange'), '例外',['未知結果先查詢；確認未保存後才允許重試或補打卡。'])
add('X06','打卡 · 處理中',exception('正在送出下班卡','請稍候','正在確認打卡結果','處理中不接受重複點擊。成功保存後才開啟工作日誌。','處理中…',None,tone='tint'), '例外',['送出期間鎖定操作，避免重複原始事件。'])
add('X07','打卡 · 已有相同紀錄',result('下班卡已存在','已取回既有結果','18:03:12','工作日期 2026 / 09 / 07\n總公司 · GPS 驗證通過\n本次未新增第二筆打卡。','繼續填寫工作日誌','R01',extra='重複操作已合併'), '例外',['取回既有原始卡後只開啟工作日誌。'])
add('X08','超出有效打卡時間',exception('超出有效打卡時間','依本人工作日期的有效值班判斷','本次無法直接打卡','目前時間不在允許時段。本次未建立原始打卡，可提出補打卡。','提出補打卡申請','B01',tone='orange'), '例外',['已移除重複返回按鈕，主操作直接進入補打卡表單。'])
add('X09','跨日班 · 日期歸屬',result('確認跨日班紀錄','客服晚班 · 王建翔','00:02 · 翌日','值班 09/07 15:30–09/08 00:00\n工作日期草案 2026 / 09 / 07\n實際打卡 2026 / 09 / 08','返回首頁','H01',extra='跨日制度草案'), '例外',['工作日期與事件時間分開顯示。'],['跨日班工作日歸屬仍待制度決策，本頁不宣稱正式定案。'])

rw=home('H05','remote')
rw.rect(36,280,318,78,C['white']);rw.text(36,280,'09:31',44,bold=True);rw.text(188,304,'上班中',16,C['muted']);rw.button(382,'下班時間尚未到',disabled=True,x=36,w=318)
rw.rect(36,487,90,25,C['white']);rw.text(36,487,'09:31',14,bold=True);rw.hot=[h for h in rw.hot if h['y']!=382]
add('H05','首頁 · 遠端上班完成',rw,'首頁',['09:31 上班原始事件已保存。','下班可用時間仍由本人當日有效值班解析。'])

manifest=dict(version='v1.0-review-r3',date='2026-09-17',figmaTarget='https://www.figma.com/design/MqojcT7acA7jVHmN2BH0Nt/Untitled',screens=screens)

(OUT/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')

# Contact sheet, suitable for an immediate in-chat preview.
preview=Image.new('RGB',(1340,1110),'#ECECF1');p=ImageDraw.Draw(preview)
p.text((44,24),'員工前台  /  出勤流程設計核對',font=ImageFont.truetype(FONT,30),fill=C['ink'])
p.text((44,70),'現代極簡卡片風 · 排班制排休／完整補打卡／請假／工作日誌',font=ImageFont.truetype(FONT,18),fill=C['muted'])
for i,(id,label) in enumerate([('H06','01  排班制首頁'),('B01','02  補打卡申請'),('R01','03  工作日誌')]):
    img=Image.open(OUT/'screens'/f'{id}.png').resize((390,900),Image.Resampling.LANCZOS);x=44+i*431
    p.text((x,123),label,font=ImageFont.truetype(FONT,18),fill=C['ink']);preview.paste(img,(x,166))
preview.save(OUT/'preview.png')

# Latest review sheet and direct evidence copies for recheck.
review_dir=OUT/'review-screenshots-2026-09-17';review_dir.mkdir(exist_ok=True)
review_ids=['H01','H06','H07','S00','S01','S05','S06','R07','R08']
latest=Image.new('RGB',(900,1980),'#ECECF1');ld=ImageDraw.Draw(latest)
ld.text((30,20),'員工前台 v1.0 · 複驗修正版',font=ImageFont.truetype(FONT,28),fill=C['ink'])
for i,id in enumerate(review_ids):
    src=Image.open(OUT/'screens'/f'{id}.png')
    src.save(review_dir/f'{id}.png')
    thumb=src.resize((260,600),Image.Resampling.LANCZOS);x=30+(i%3)*290;y=80+(i//3)*630
    ld.text((x,y),id,font=ImageFont.truetype(FONT,18),fill=C['ink']);latest.paste(thumb,(x,y+28))
latest.save(review_dir/'latest-review.png')

# Full vector canvas, with each screen grouped for later Figma import.
cols=5;cellw=450;cellh=1050;rows=math.ceil(len(screens)/cols);W=cols*cellw+64;H=rows*cellh+180
parts=[f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}"><rect width="100%" height="100%" fill="#E9E9EF"/><text x="40" y="65" font-family="Noto Sans TC" font-size="36" font-weight="700">員工前台 · 出勤流程設計核對</text><text x="40" y="110" font-family="Noto Sans TC" font-size="20" fill="#666675">打卡／補打卡／排休／請假／工作日誌 · 草案 v1.0 · 制度待決項目請搭配 review.html 旁註</text>']
for i,s in enumerate(screens):
    x=40+(i%cols)*cellw;y=160+(i//cols)*cellh
    raw=(OUT/'screens'/f'{s["id"]}.svg').read_text(encoding='utf-8');body=raw[raw.index('</title>')+8:raw.rindex('</svg>')]
    parts.append(f'<g id="{s["id"]}" transform="translate({x},{y})"><text x="0" y="25" font-family="Noto Sans TC" font-size="18" font-weight="700">{html.escape(s["id"]+" · "+s["title"])}</text><g transform="translate(0,55)">{body}</g></g>')
parts.append('</svg>');board_svg=''.join(parts);(OUT/'employee-portal-board.svg').write_text(board_svg,encoding='utf-8')
capture_html='<!doctype html><html><head><meta charset="utf-8"><title>員工前台 Figma 匯入</title><style>html,body{margin:0;background:#E9E9EF}svg{display:block}</style><script src="https://mcp.figma.com/mcp/html-to-design/capture.js" async></script></head><body>'+board_svg+'</body></html>'
(OUT/'figma-capture-board.html').write_text(capture_html,encoding='utf-8')
print(json.dumps({'output':str(OUT),'screens':len(screens),'textBounds':'all within artboards'},ensure_ascii=False))

template=(OUT/'review_template.html').read_text(encoding='utf-8')
(OUT/'review.html').write_text(template.replace('/*MANIFEST*/{}',json.dumps(manifest,ensure_ascii=False)),encoding='utf-8')
