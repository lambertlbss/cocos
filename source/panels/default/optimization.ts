import type { Preview, PreviewRequest, PreviewRow } from '../../optimization/preview';
import type { Result } from '../../optimization/service';
import type { CleanupItem } from '../../optimization/recovery';

type Request = <T>(message:string,...args:unknown[])=>Promise<T>;
type Action = ()=>void | Promise<void>;
const captions = { x:'X 坐标', y:'Y 坐标', width:'宽度', height:'高度', image:'图片' };
const steps = ['读取设计','匹配与调整','确认更新','检查与清理'];

function el<K extends keyof HTMLElementTagNameMap>(tag:K, text?:string, cls?:string):HTMLElementTagNameMap[K] {
    const element=document.createElement(tag);
    if (text!==undefined) element.textContent=text;
    if (cls) element.className=cls;
    return element;
}
const note=(text:string, warning=false)=>el('p',text,warning?'opt-warning':'opt-note');
const group=(...items:HTMLElement[])=>{ const box=el('div','','opt-line');box.append(...items);return box; };
const card=(...items:HTMLElement[])=>{ const box=el('div','','opt-card');box.append(...items);return box; };
function label(text:string,item:HTMLElement):HTMLElement {
    const node=el('label',text,'opt-label');node.append(item);return node;
}
function field(value='',hint=''):HTMLInputElement {
    const input=el('input');input.type='text';input.spellcheck=false;input.value=value;input.placeholder=hint;
    return input;
}
function check(text:string,checked:boolean,change:(v:boolean)=>void) {
    const wrap=el('label','','opt-check');
    const input=el('input');input.type='checkbox';input.checked=checked;input.onchange=()=>change(input.checked);
    wrap.append(input,el('span',text));return wrap;
}
function select(rows:string[][],value='') {
    const input=el('select');
    for (const [key,text] of rows) {
        const option=el('option',text);option.value=key;input.append(option);
    }
    input.value=value;return input;
}
function details(title:string,...items:HTMLElement[]) {
    const section=el('details','','opt-card');
    section.append(el('summary',title),...items);return section;
}
function numeric(value:number|string) { return typeof value==='number'?String(Number(value.toFixed(3))):value; }

export class OptimizationPanel {
    private body:HTMLElement;
    private area:HTMLElement;
    private status:HTMLElement;
    private busy=false;
    private args:PreviewRequest={link:''};
    private selected=new Set<string>();
    private preview?:Preview;
    private list:string[]=[];
    private old:HTMLButtonElement;
    private normal:HTMLButtonElement;

    constructor(private host:HTMLElement,private request:Request,private blocked:()=>boolean) {
        const get=<T extends HTMLElement>(id:string)=>host.querySelector<T>('#'+id)!;
        this.area=get('optimization');this.body=get('opt-body');this.status=get('opt-message');
        this.old=get('mode-optimize');this.normal=get('mode-create');
        this.old.onclick=()=>this.switch(true);
        this.normal.onclick=()=>this.switch(false);
    }
    private switch(active:boolean) {
        if (this.busy || this.blocked() || active===!this.area.hidden) return;
        this.host.classList.toggle('is-optimizing',active);
        this.area.hidden=!active;
        this.old.setAttribute('aria-pressed',String(active));
        this.normal.setAttribute('aria-pressed',String(!active));
        this.preview=undefined;this.selected.clear();
        if (active) {
            const link=this.host.querySelector<HTMLInputElement>('#source-url')!.value.trim();
            this.args={link:this.args.link || link};this.start();
        } else {
            this.body.replaceChildren();
            void this.call('invalidate').catch(()=>undefined);
        }
    }
    private call<T>(action:string, payload:unknown={}):Promise<T> {return this.request<T>('optimize-prefab',action,payload);}
    private button(text:string,action:Action,style=''):HTMLButtonElement {
        const button=el('button',text,'button '+style);button.type='button';
        button.onclick=()=>{if (!this.busy) void this.run(action);};
        return button;
    }
    private async run(action:Action) {
        this.busy=true;
        this.normal.disabled=true;this.old.disabled=true;
        this.body.setAttribute('inert','');
        this.status.hidden=false;this.status.className='';this.status.textContent='正在核对，请稍候…';
        try {
            await action();
            this.status.hidden=true;
        } catch(e) {
            this.status.textContent=e instanceof Error?e.message:String(e);
            this.status.className='opt-warning';this.status.hidden=false;this.area.scrollTop=0;
        } finally {
            this.body.removeAttribute('inert');this.normal.disabled=false;this.old.disabled=false;this.busy=false;
        }
    }
    private page(index:number,title:string,...content:HTMLElement[]) {
        this.host.querySelector('#opt-steps')!.replaceChildren(...steps.map((name,i)=>el('span',(i+1)+'  '+name,i===index?'current':'')));
        this.body.replaceChildren(el('h2',title),...content);this.area.scrollTop=0;
    }
    private ask(title:string,text:string,action:Action,confirm:string,back:Action,danger=false) {
        const previous=Array.from(this.body.children);
        const prevSteps=Array.from(this.host.querySelector('#opt-steps')!.children);
        this.body.replaceChildren(el('h2',title),card(note(text,danger)),
            group(this.button('取消',()=>{this.body.replaceChildren(...previous);this.host.querySelector('#opt-steps')!.replaceChildren(...prevSteps);}),
                this.button(confirm,action,danger?'opt-danger':'primary')),this.button('返回读取设计',back));
        this.area.scrollTop=0;
    }
    private start() {
        this.preview=undefined;this.selected.clear();
        const link=field(this.args.link,'粘贴带 node-id 的单个 Frame 链接');
        const target=field(this.args.target,'有还原标记时自动识别，可留空');
        const list=el('div','','opt-list');
        const search=field('','按预制体名称或目录筛选');
        const render=()=>{
            const items=this.list.filter(x=>x.toLowerCase().includes(search.value.trim().toLowerCase()));
            list.replaceChildren(...items.slice(0,80).map(url=>this.button(url,()=>{
                target.value=url;target.dispatchEvent(new Event('input'));(chooser as HTMLDetailsElement).open=false;
            })));
            if (items.length>80) list.append(note('共 '+items.length+' 份，请输入关键词缩小范围。'));
            if (!items.length) list.append(note('没有匹配的预制体。'));
        };
        search.oninput=render;
        const chooser=details('从项目中选择预制体',search,list);
        chooser.ontoggle=()=>{
            if (chooser.open && !this.busy) void this.run(async()=>{this.list=await this.call<string[]>('targets');render();});
        };
        const sync=()=>{this.args={link:link.value.trim(),target:target.value.trim() || undefined};};
        link.oninput=sync;target.oninput=sync;
        this.page(0,'更新已有预制体',
            note('以 Cocos 最新保存版本为准。读取只生成预览，更新与清理分开确认。'),
            card(label('Figma 设计副本',link),label('已有预制体 · 无标记旧稿请手选',target),chooser,
                this.button('读取并对照最新预制体',async()=>{sync();await this.read();},'primary')),
            this.button('恢复选中预制体的上次更新',async()=>{
                if (!target.value.trim()) throw new Error('请先从项目中选择要恢复的预制体。');
                const info=await this.call<Result>('restoreInfo',{target:target.value.trim()});
                this.restore(info);
            }));
    }
    private restore(info:{url:string;uuid:string;batch:string}) {
        this.ask('恢复上次更新',info.url+' 将恢复至本次更新前，包含已核实的旧图和原 Meta。保留新建图片，只能恢复一次。',async()=>{
            const result=await this.call<string>('restore',{uuid:info.uuid,batch:info.batch});
            this.page(3,'已核实恢复结果',note(result),this.button('返回读取设计',()=>this.start()));
        },'确认恢复',()=>this.start(),true);
    }
    private async read() {
        this.selected.clear();
        const view = await this.call<Preview>('preview',this.args);
        this.preview=view;
        this.args.target=view.url;
        this.args.strategy=view.strategy==='follow'?'follow':'incremental';
        this.adjust(view);
    }
    private identity(p:Preview) {
        return card(el('strong',p.title),el('p',p.url),note(p.uuid),
            note(p.session.live?'当前编辑器内更新，保存后刷新':'后台更新，核验后自动打开'));
    }
    private match(p:Preview) {
        const paths=new Map(p.targets.map(v=>[v.id,v.path]));
        const filter=field('','搜索 Figma 图层或已关联节点');
        const left=select([]),right=select([['','解除此图层关联'],...p.targets.map(v=>[v.id,v.path+' · '+v.id])]);
        const ref=el('div');
        const show=()=>{
            right.value=p.mappings[left.value] ?? '';
            ref.textContent=left.value?'当前对应 '+(paths.get(p.mappings[left.value]) || '未关联'):'没有匹配图层';
        };
        const populate=()=>{
            const term=filter.value.toLowerCase();
            const rows=p.layers.filter(x=>(x.path+' '+(paths.get(p.mappings[x.id])??'')).toLowerCase().includes(term));
            left.replaceChildren(...rows.map(v=>{
                const item=el('option',(p.mappings[v.id]?'已关联 · ':'未关联 · ')+v.path+' · '+v.id);
                item.value=v.id;return item;
            }));show();
        };
        filter.oninput=populate;left.onchange=show;populate();
        const scale=field(String(p.scale));
        scale.disabled=!p.manualOnly;
        const pairs=details('查看全部对应关系',...p.layers.map(l=>note(l.path+' → '+(paths.get(p.mappings[l.id])??'未关联'))));
        const panel=details('图层与节点 · 已关联 '+Object.keys(p.mappings).length+' / '+p.layers.length,
            note('手动关联位置时，先对应两边的参考父节点，再选择子节点。继承旧节点会保留它原来的点击事件。'),
            filter,label('Figma 图层',left),note(''),ref,label('Cocos 目标节点',right),label('每个 Cocos 单位对应的设计像素',scale),
            this.button('调整关联并重新分析',async()=>{
                if (!left.value) throw new Error('请选择要关联的图层。');
                const manual={...this.args.manual};
                if (right.value) {
                    for (const [layer,assigned] of Object.entries(p.mappings)) {
                        if (layer!==left.value && assigned===right.value) manual[layer]='';
                    }
                }
                manual[left.value]=right.value;
                this.args={...this.args,manual,scale:Number(scale.value)};
                await this.read();
            }),pairs);
        panel.open=p.manualOnly && !Object.keys(p.mappings).length;
        return panel;
    }
    private directory(p:Preview) {
        const dir=field(p.scan.dir,'db://assets/textures/views/系统目录');
        const section=details('系统静态图片目录 · '+(p.scan.dir.split('/').pop()||'待选择'),
            label('系统目录',dir),this.button('重新扫描',async()=>{
                this.args={...this.args,dir:dir.value.trim(),approved:undefined,output:undefined};await this.read();
            }));
        if (p.scan.warning) { section.append(note(p.scan.warning,true));section.open=true; }
        if (!p.scan.exists && p.scan.dir) section.append(this.button('创建对应目录',()=>{
            this.ask('创建静态目录',p.scan.dir,async()=>{
                await this.call('createDir',{token:p.token});await this.read();
            },'确认创建',()=>this.start());
        }));
        if (p.scan.folders.length) {
            const output=select(p.scan.folders.map(f=>[f.url,f.url+' · '+f.count+' 张']),p.output);
            const dirs=new Set(p.approved);
            section.append(label('新图片保存到',output),note('只检查下列已选目录直属图片，删除前仍需逐张确认。'));
            p.scan.folders.forEach(f=>section.append(check(f.url+' · '+f.count+' 张',dirs.has(f.url),value=>{
                if (value) dirs.add(f.url);else dirs.delete(f.url);
            })));
            section.append(this.button('应用目录选择并重新分析',async()=>{
                this.args={...this.args,approved:[...dirs],output:output.value};await this.read();
            }));
        }
        return section;
    }

    private row(row:PreviewRow,choice?:HTMLElement) {
        const block=el('div','','opt-row');
        block.append(choice || el('strong',row.path+' · '+captions[row.field]));
        if (row.conflict) block.append(note('请单独核对。当前值、来源或显示参数存在差异。',true));
        if (row.field==='image') {
            const thumbs=el('div','','opt-thumbs');
            for (const [name,url,src] of [['当前图片',row.oldUrl,row.oldPreview],[row.reuse?'复用已有图':'创建新图',row.newUrl,row.newPreview]]) {
                const tile=el('div');
                if (src) {const pic=el('img');pic.src=src;pic.alt=name!;tile.append(pic);}
                tile.append(el('strong',name),note(url!));thumbs.append(tile);
            }
            block.append(thumbs);
            if (choice && !row.reuse) {
                const name=field(row.imageName);
                block.append(group(name,this.button('改名并预览',async()=>{
                    this.args.names={...this.args.names,[row.id]:name.value.trim()};await this.read();
                })));
            }
        } else block.append(el('div',numeric(row.before)+'  →  '+numeric(row.after),'opt-values'));
        if (row.adjustment) block.append(note(row.adjustment));
        if (row.requires?.length) block.append(note('需同时更新关联属性。'));
        return block;
    }
    private adjust(p:Preview) {
        const back=this.button('更换设计或目标',()=>this.start());
        const refresh=this.button('重新分析',()=>this.read());
        const footer=group(back,refresh);
        if (p.restore) footer.append(this.button(p.pending?'恢复中断操作':'恢复上次更新',()=>this.restore({...p,batch:p.restore!})));
        this.page(1,'匹配与调整',this.identity(p));
        if (p.pending) { this.body.append(note('上次操作尚未收尾，请先核实恢复资料。',true),footer);return; }
        if (p.session.dirty) {
            this.body.append(note('当前编辑器有未保存修改。保存当前内容后将重新分析，取消则不执行更新。',true),
                this.button('保存当前编辑内容并重新分析',async()=>{await this.call('save',{token:p.token});await this.read();},'primary'),footer);
            return;
        }
        if (p.session.reason) this.body.append(note(p.session.reason,true));
        if (p.ordinary) {
            this.body.append(card(note('此预制体已由普通导入管理。原来源标识 '+p.ordinary,true),
                this.button('转为老界面优化管理',()=>this.ask('确认交接管理方式',
                    p.url+' 交接后原普通导入绑定只读，批量和 MCP 也不能再通过旧绑定改它。本次交接不会改动节点或图片。',
                    async()=>{await this.call('handover',{token:p.token});await this.read();},'确认交接',()=>this.start()),'primary')));
        }
        const strategy=select([['incremental','增量更新 · 仅本轮变化'],['follow','跟随当前设计稿 · 逐项确认']],p.strategy);
        strategy.disabled=p.manualOnly;
        strategy.onchange=()=>{void this.run(async()=>{
            this.args.strategy=strategy.value==='incremental'?'incremental':'follow';await this.read();
        });};
        this.body.append(label('更新策略',strategy),this.match(p),this.directory(p));
        if (p.warnings.length) this.body.append(details('跳过和提醒 · '+p.warnings.length,...p.warnings.map(x=>note(x,true))));
        const next=this.button('检查已选变化',()=>this.confirm(p),'primary');
        const count=el('strong');
        const list=el('div','','opt-rows');
        const sync=()=>{
            next.disabled=!this.selected.size || !!p.ordinary || !!p.session.reason;
            count.textContent='已选 '+this.selected.size+' / '+p.changes.length+' 项';
        };
        const draw=()=>{
            const rows=p.changes.map(row=>{
                const toggle=check(row.path+' · '+captions[row.field],this.selected.has(row.id),checked=>{
                    if (checked) this.selected.add(row.id);else this.selected.delete(row.id);
                    sync();
                });
                return this.row(row,toggle);
            });
            list.replaceChildren(...rows);sync();
        };
        const pick=(kind:string)=>{
            this.selected.clear();
            for (const row of p.changes) {
                if (row.conflict) continue;
                const type=row.field==='image'?'图片':['x','y'].includes(row.field)?'位置':'尺寸';
                if (type===kind || kind==='全部') this.selected.add(row.id);
            }
            draw();
        };
        draw();
        if (p.changes.length) {
            this.body.append(group(count,...['位置','尺寸','图片','全部','清空'].map(k=>this.button(k,()=>pick(k),'compact'))),
                note('快捷选择会跳过需要单独核对的项目。修改关联、策略、图片名或目录后需重新勾选。'),list);
        } else this.body.append(note('没有可写入的差异。可检查关联、提醒或切换策略。'));
        const actions=group(next);
        if (p.canPair && !p.ordinary && !p.session.reason) actions.append(this.button('仅保存当前关联',()=>{
            this.ask('保存本副本的关联','将保存当前核实的 '+Object.keys(p.mappings).length+' 个对应关系和解除记录，不改动节点及图片。',
                async()=>{await this.call('bind',{token:p.token});await this.read();this.body.prepend(note('已保存对应关系。'));},
                '确认保存关联',()=>this.start());
        }));
        this.body.append(actions,footer);
    }
    private confirm(p:Preview) {
        const rows=p.changes.filter(row=>this.selected.has(row.id));
        if (!rows.length || rows.some(x=>x.requires?.some(id=>!this.selected.has(id)))) throw new Error('请勾选关联的尺寸和位置，或跳过整组。');
        const images=rows.filter(x=>x.field==='image');
        this.page(2,'确认更新 · '+rows.length+' 项',this.identity(p),
            note('未选 '+(p.changes.length-rows.length)+' 项保留 Cocos 现值。更新会保存当前关联并保留一次本机恢复点。'),
            note('图片改绑 '+images.length+' 处，需新建 '+new Set(images.filter(x=>!x.reuse).map(x=>x.newUrl)).size+' 张。此步不会删除旧图。'),
            ...rows.map(row=>this.row(row)),
            group(this.button('返回调整',()=>this.adjust(p)),this.button('确认更新预制体',async()=>{
                const result=await this.call<Result>('apply',{token:p.token,ids:rows.map(x=>x.id)});
                this.result(result);
            },'primary')),this.button('重新读取最新版本',()=>this.read()));
    }
    private result(r:Result) {
        this.page(3,'预制体已保存',card(el('strong',r.url),
            note((r.count?'更新 '+r.count+' 项，':'')+'本次新增 '+r.created.length+' 张图片。'),
            ...r.created.map(url=>note(url)),note('本机恢复点 '+r.backup)));
        if (r.displayError) this.body.append(note('尚未打开或刷新，请勿重复提交。'+r.displayError,true),
            this.button('仅重试打开与校验',async()=>this.result(await this.call<Result>('show',r))));
        if (r.allowReview) {
            this.body.append(note('可以直接结束并保留全部旧图。仅检查本次实际换下的图片。'),
                this.button('检查旧图引用',async()=>{
                    const report=await this.call<{token:string;items:CleanupItem[]}>('review',r);
                    this.review(r,report);
                },'primary'));
        }
        this.body.append(group(this.button('结束并返回',()=>this.start()),this.button('恢复上次更新',()=>this.restore(r))));
    }
    private review(r:Result,report:{token:string;items:CleanupItem[]}) {
        const selected=new Set<string>();
        const remove=this.button('删除已选旧图',()=>{
            const lines=report.items.filter(x=>selected.has(x.key)).map(x=>x.url);
            if (!lines.length) return;
            this.ask('即将删除 '+lines.length+' 张旧图',lines.join('\n')+'\n操作前会再次检查引用、备份和目录。',async()=>{
                const notes=await this.call<string[]>('delete',{token:report.token,ids:[...selected]});
                this.page(3,'清理结果',...notes.map(text=>note(text)),note('备份位置 '+r.backup),this.button('结束',()=>this.start()));
            },'确认删除 '+lines.length+' 张',()=>this.start(),true);
        },'opt-danger');
        remove.disabled=true;
        this.page(3,'检查旧图引用',note('静态检查可能遗漏运行时拼接路径和同事尚未提交的改动。建议提交前再次核对。',true));
        for (const [key,title] of [['free','未发现静态引用'],['used','仍有引用'],['outside','范围外'],['unknown','无法确认']]) {
            const items=report.items.filter(x=>x.status===key);
            if (!items.length) continue;
            const section=card(el('strong',title+' · '+items.length));
            for (const item of items) {
                section.append(key==='free'?check(item.url,false,value=>{
                    if (value) selected.add(item.key);else selected.delete(item.key);
                    remove.disabled=!selected.size;
                }):el('p',item.url),note(item.reason));
                if (item.references.length) section.append(details('查看引用 · '+item.references.length,...item.references.map(url=>note(url))));
            }
            this.body.append(section);
        }
        this.body.append(group(this.button('保留全部并结束',()=>this.start()),remove));
    }
}
