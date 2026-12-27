'use strict';
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.BadgeProgress=api;})(typeof globalThis==='object'?globalThis:this,function(){
 const value=n=>Number.isFinite(n)&&n>=0?n:null;

 const gradients=[['#788e9c','#a4bac5'],['#769575','#aac39a'],['#48a77a','#83c998'],
  ['#3c9fa9','#78cece'],['#467fb4','#83b8df'],['#526ebc','#91a5e4'],
  ['#8965b9','#b99be0'],['#b15ba5','#db94ce'],['#b85b76','#df94a5'],['#bb8e3f','#ecd18a']];
 function project(def,input={}){
  const actual=value(input.registered),known=actual!==null,end=def.tiers.at(-1);
  const pending=Math.min(value(input.pending)||0,known?Math.max(0,end.goal-actual):end.goal);
  const expected=known?Math.min(end.goal,actual+pending):null;
  const complete=known&&actual>=end.goal;
  const target=def.tiers.find(t=>t.goal>Math.max(actual||0,expected||0))||end;
  const owned=[...def.tiers].reverse().find(t=>known&&actual>=t.goal)||null;
  const gradient=gradients[Math.max(0,Math.min(gradients.length-1,def.tiers.indexOf(owned)))];

  const floor=0;
  const ratio=n=>Math.max(0,Math.min(100,n/target.goal*100));
  return {known,actual,expected,pending,complete,owned,target,floor,goal:target.goal,
   registeredPercent:complete?100:known?ratio(actual):0,expectedPercent:known?ratio(expected):0,
   remaining:known?Math.max(0,target.goal-actual):null,expectedRemaining:known?Math.max(0,target.goal-expected):null,
   color:gradient[0],gradient,unit:def.unit};
 }
 function duration(hours){if(!Number.isFinite(hours))return '—';const minutes=Math.max(0,Math.ceil(hours*60));return Math.floor(minutes/60)+' giờ '+String(minutes%60).padStart(2,'0')+' phút';}
 function count(n,unit){return n===null?'—':unit==='hours'?duration(n):Number(n.toFixed(2)).toLocaleString()+' trò chơi';}
 return Object.freeze({project,duration,count});
});
