class DvrPCM extends AudioWorkletProcessor {
 constructor(){super();this.pcm=new Int16Array(1600);this.i=0;this.phase=0;this.sum=0;this.n=0;}
 process(inputs){let x=inputs[0]?.[0];if(!x)return true;for(let v of x){this.sum+=v;this.n++;this.phase+=16000;if(this.phase>=sampleRate){this.phase-=sampleRate;let s=Math.max(-1,Math.min(1,this.sum/this.n));this.pcm[this.i++]=s<0?s*32768:s*32767;this.sum=0;this.n=0;if(this.i===1600){this.port.postMessage(this.pcm.buffer,[this.pcm.buffer]);this.pcm=new Int16Array(1600);this.i=0}}}return true;}
}registerProcessor('dvr-pcm',DvrPCM);