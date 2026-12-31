import {Check} from 'lucide-react';
import {isClosedTask} from '@/lib/taskViews';
// Círculo de concluir (padrão ClickUp/Todoist): um toque conclui, outro reabre.
export function TaskCheck({status,title,disabled,onToggle}:{status:string;title:string;disabled?:boolean;onToggle:(next:string)=>void}){
 const done=status==='concluída',closed=isClosedTask({status});
 return <button type="button" disabled={disabled} onClick={e=>{e.stopPropagation();onToggle(closed?'pendente':'concluída')}} aria-label={closed?`Reabrir ${title}`:`Concluir ${title}`} title={closed?'Reabrir':'Concluir'} className="group/check h-11 w-11 -m-2 shrink-0 inline-flex items-center justify-center disabled:opacity-50"><span className={`h-5 w-5 rounded-full border-2 inline-flex items-center justify-center transition-colors ${done?'bg-emerald-500 border-emerald-500 text-white':'border-muted-foreground/50 group-hover/check:border-emerald-500 group-hover/check:text-emerald-500 text-transparent'}`}><Check size={12} strokeWidth={3}/></span></button>;
}
