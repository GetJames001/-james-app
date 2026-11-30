import assert from 'node:assert/strict';
import test from 'node:test';
import {createManualTurnGate} from '../manual-turn-gate.mjs';

function session() {
  let now=0, microphone=false, next=0;
  const timers=new Map(), faults=[], items=[], frames=[];
  const gate=createManualTurnGate({
    now:()=>now,
    arm:(fn,delay)=>{timers.set(++next,{fn,due:now+delay});return next;},
    disarm:id=>timers.delete(id),
    setMic:enabled=>{microphone=enabled;},
    send:frame=>{frames.push(frame.type);},
    onCommitted:id=>items.push(id),
    onFailure:code=>faults.push(code),
  });
  function advance(ms){
    const end=now+ms;
    while(true){
      const task=[...timers].sort((a,b)=>a[1].due-b[1].due).find(([,t])=>t.due<=end);
      if(!task)break;
      timers.delete(task[0]);now=task[1].due;task[1].fn();
    }
    now=end;
  }
  function hold(gesture) {
    assert.equal(gate.press(gesture),true);
    assert.equal(gate.receive({type:'input_audio_buffer.cleared',event_id:'clear-'+gesture}),true);
    assert.equal(microphone,true);
    advance(500);
    assert.equal(gate.release(gesture),true);
    assert.equal(microphone,false);
  }
  const commit=id=>gate.receive({type:'input_audio_buffer.committed',item_id:id});
  assert.equal(gate.ready({vadDisabled:true,channelOrdered:true,channelReliable:true}),true);
  return {gate,advance,hold,commit,faults,items,frames,mic:()=>microphone};
}

test('a three-second acknowledgement completes once and the next turn stays on the same connection',()=>{
  const s=session();s.hold('first');s.advance(3000);
  assert.equal(s.gate.state(),'committing');
  assert.equal(s.mic(),false);
  assert.equal(s.commit('spoken-first'),true);
  assert.equal(s.commit('spoken-first'),false);
  s.hold('next');assert.equal(s.commit('spoken-next'),true);s.advance(6000);
  assert.deepEqual(s.items,['spoken-first','spoken-next']);
  assert.deepEqual(s.faults,[]);
  assert.deepEqual(s.frames,['input_audio_buffer.clear','input_audio_buffer.commit','input_audio_buffer.clear','input_audio_buffer.commit']);
  assert.equal(s.mic(),false);
  assert.equal(s.gate.state(),'idle');
});

test('no acknowledgement still fails closed at the limit, without a resend or a hot microphone',()=>{
  const s=session();s.hold('first');s.advance(4999);
  assert.equal(s.gate.state(),'committing');
  assert.equal(s.mic(),false);
  s.advance(1);
  assert.equal(s.gate.state(),'failed');
  assert.deepEqual(s.faults,['commit_timeout']);
  assert.equal(s.commit('late'),false);
  assert.deepEqual(s.items,[]);
  assert.equal(s.frames.filter(f=>f==='input_audio_buffer.commit').length,1);
  assert.equal(s.mic(),false);
});

test('closing during the grace period drops late results and keeps the microphone off',()=>{
  const s=session();s.hold('first');s.advance(3200);s.gate.close();s.advance(7000);
  assert.equal(s.commit('late'),false);
  assert.equal(s.mic(),false);
  assert.deepEqual(s.items,[]);
  assert.deepEqual(s.faults,[]);
});
