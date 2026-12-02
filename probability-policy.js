/* Calculation policy is independent of crate/Buff/placed-unit presentation. */
(function(root){
 'use strict';
 const SCALE=1000000000000n;
 const D=root.CrateProbabilityDisplay||(typeof require==='function'?require('./probability-display.js'):null),PROBABILITY_SCALE=10n**40n;
 function config(){return {requests:1,scope:'one first-frame request on the readable layout; ignores player/crate counts and excludes automatic starting forces and trigger execution'};}
 function decimal(value){const [a,e='0']=String(value).toLowerCase().split('e'),[whole,f='']=a.split('.');let n=BigInt(whole+f),d=1n,k=f.length-Number(e);if(k>=0)d=10n**BigInt(k);else n*=10n**BigInt(-k);return [n,d];}
 function fraction(n,d){if(!d)return {numerator:'0',denominator:'1'};let a=n<0n?-n:n,b=d;while(b){const r=a%b;a=b;b=r;}return {numerator:String(n/a),denominator:String(d/a)};}
 const round=D.round;
 function format(value,difference=false){value=round(value);return(value<0?'−':difference&&value>0?'+':'')+Math.abs(value).toFixed(1);}
 function probabilityInteger(value){const[n,d]=decimal(value);return n*PROBABILITY_SCALE/d;}
 function display(data,ordinary,values,mode,info={},absolute=false){
  const difference=mode==='difference',entries=new Map(),N=data.probability.sampleCount;
  const open=info.baselineProbability??ordinary.baselineProbability,base=absolute?1/N:open;
  const [bn,bd]=absolute?[1n,BigInt(N)]:decimal(base),baselineNumerator=bn*SCALE,denominator=bd*SCALE;
  const baseMultiplier=absolute?open*N:1;
  let maxMultiplier=0;
  for(const c of data.cells){
   const k=c.y*512+c.x,p=values[k]||0,probability=difference?p-c.probability:p;
   const raw=absolute?probability*N:relativeValue(c),q=BigInt(Math.round(raw*Number(SCALE))),multiplier=round(raw);
   entries.set(k,{numerator:q*bn,rawMultiplier:Number(q)/Number(SCALE),multiplier,isBaseline:!difference&&multiplier===round(baseMultiplier),
    isZero:multiplier===0,probability,probabilityNumerator:probabilityInteger(probability)});
   maxMultiplier=Math.max(maxMultiplier,Math.abs(multiplier));
  }
  const zero={numerator:0n,multiplier:0,isBaseline:false,probability:0},get=c=>c&&!c.virtual?entries.get(c.y*512+c.x)||zero:zero;
  const metadata={...ordinary.metadata,mode:difference?'opening-minus-regular':'opening-average',probabilityPolicy:mode,framePolicy:'fixed-initial-frame-0',...info,multiplierBasis:absolute?'absolute':'relative',baseMultiplier,baselineProbability:base,baselineNumerator:String(baselineNumerator),maxMultiplier,numericPrecision:'display: nearest 0.1, half away from zero; raw multipliers retained to 1e-12 for aggregation',baseline:fraction(bn,bd)};
  function relativeValue(c){return (open?(values[c.y*512+c.x]||0)/open:0)-(difference?ordinary.get(c).multiplier:0);}
  return {relativeFraction:c=>fraction(BigInt(Math.round(relativeValue(c)*Number(SCALE))),SCALE),get,maxMultiplier,baseMultiplier,baselineNumerator,baselineProbability:base,_denominator:denominator,difference,metadata,format:value=>format(value,difference),
   meetsThreshold:(c,min)=>Math.abs(get(c).multiplier)>=(min||0),
   showLabel:(c,includeBaseline=false,includeZero=false)=>(includeZero||get(c).multiplier!==0)&&(difference||includeBaseline||!get(c).isBaseline),
   cellAlpha:(c,o={})=>o.enabled===false||!get(c).multiplier&&!o.includeZero?0:o.opaque?1:root.CrateProbabilityDisplay.alpha(o.opacity??.55,get(c).isBaseline,o.baselineFactor),
   probabilityDenominator:PROBABILITY_SCALE,probabilityNumerator:c=>get(c).probabilityNumerator||0n,
   exactFraction:c=>fraction(get(c).numerator,baselineNumerator),
   exportCell:c=>({probability:get(c).probability,probabilityNumerator:String(get(c).probabilityNumerator),multiplier:get(c).probability*data.probability.sampleCount,displayMultiplier:get(c).multiplier,relativeMultiplier:round(relativeValue(c)),rawRelativeMultiplier:relativeValue(c),isBaseline:get(c).isBaseline}),
   probability:c=>get(c).probability};
 }
 function create({getState,getOrdinary,publish,onPending,onError}){
  let mode='regular',worker=null,revision=0,result=null,waiting=null;
  const cache=new WeakMap();
  function cancel(){revision++;worker?.terminate();worker=null;waiting?.();waiting=null;onPending?.(false);}
  async function refresh(){const data=getState().data,ordinary=getOrdinary();cancel();if(!data||data.metadata.previewOnly)return;
   const absolute=getState().multiplierBasis==='absolute',regular=absolute?D.absolute(data,ordinary):ordinary;
   if(mode==='regular'){getState().probabilityPolicy='regular';getState().openingConfig=null;publish(regular);return;}
   const ticket=revision;onPending?.(true);getState().probabilityPolicy=mode;
   try{let value=cache.get(data);const configValue=value?.config||config();
    getState().openingConfig=configValue;
    if(!value){worker=new Worker(new URL('opening-probability-worker.js?v=3',document.baseURI));globalThis.CrateCacheDebug?.attach(worker);value=await new Promise((resolve,reject)=>{waiting=()=>resolve(null);worker.onmessage=({data:m})=>{if(m.error)reject(Error(m.error));else resolve(m);};const failed=e=>reject(Error(e.message||'Unreadable opening probabilities'));worker.onerror=failed;worker.addEventListener('messageerror',failed);worker.postMessage({data:{metadata:{size:data.metadata.size},probability:{attemptLimit:data.probability.attemptLimit},cells:data.cells.map(c=>({x:c.x,y:c.y,candidate:c.candidate,track:c.track,float:c.float,primary:c.primary,land:c.land,status:c.status,postLand:c.postLand,bridge:c.bridge}))},config:configValue});});
     if(!value||ticket!==revision||data!==getState().data)return;value.config=configValue;cache.set(data,value);
    }
    result=value;publish(display(data,ordinary,value.values,mode,{...value.info,opening:{...configValue,baselineProbability:value.info.baselineProbability}},absolute));
   }catch(error){if(ticket===revision){mode='regular';getState().probabilityPolicy='regular';getState().openingConfig=null;publish(regular);onError?.(error);}}
   finally{if(ticket===revision){worker?.terminate();worker=null;waiting=null;onPending?.(false);}}
  }
  return {refresh,setMode(value){mode=value;return refresh();},get mode(){return mode;},get pending(){return !!worker;},get result(){return result;},cancel};
 }
 const api={config,display,create,format,round};root.CrateProbabilityPolicy=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
