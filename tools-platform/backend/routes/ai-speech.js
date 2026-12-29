'use strict';
const express=require('express'),multer=require('multer');
const {getTenantId,runWithTenant}=require('../models/tenant-context');
const speech=require('../models/ai-speech');
const fishTts=require('../models/fish-audio-tts');
const shortener=require('../models/device-reply-shortener');
// 手机要等整段声音合成完才播：超过这么多字先压成几句重点（和小设备念长回复一样）
const MAX_WHOLE_READ_CHARS=200;
const router=express.Router(),active=new Set(),ttsControllers=new Map(),readAloudControllers=new Map();
router.use((req,res,next)=>{
    res.setHeader('Cache-Control','no-store');
    if(!req.user)return res.status(401).json({code:'AUTH_REQUIRED',error:'请先登录'});
    if(req.headers.origin){try{if(new URL(req.headers.origin).host!==req.headers.host)throw Error();}catch(_error){return res.status(403).json({code:'ORIGIN_MISMATCH',error:'请在平台页面使用语音输入'});}}
    next();
});
router.get('/',async(_req,res)=>{
    try{res.json(await speech.capability());}
    catch(error){res.json({enabled:false,code:'AI_SPEECH_UNAVAILABLE',error:error.code==='AI_SPEECH_UNAVAILABLE'?error.message:'暂时无法读取语音模型配置'});}
});
router.get('/read-aloud',async(req,res)=>{
    const tenant=getTenantId();
    try{
        const status=await runWithTenant(tenant,()=>fishTts.getReadAloudStatus(req.user));
        res.json(status);
    }catch(_error){
        res.json({enabled:false,allowed:false,hasKey:false,provider:'fish-audio',voices:[],defaultVoiceId:'',selectedVoiceId:''});
    }
});
router.put('/read-aloud/voice',async(req,res)=>{
    const tenant=getTenantId();
    try{
        const voiceId=typeof req.body?.voiceId==='string'?req.body.voiceId:'';
        const status=await runWithTenant(tenant,()=>fishTts.setReadAloudVoice(req.user,voiceId));
        res.json(status);
    }catch(error){
        const status=error?.statusCode||500;
        res.status(status).json({code:error?.code||'READ_ALOUD_VOICE_FAILED',error:error?.message||'保存默认朗读音色失败'});
    }
});
router.post('/read-aloud',async(req,res)=>{
    const tenant=getTenantId(),key=`${tenant}::${req.user.username}`;
    const turnId=typeof req.body?.turnId==='string'?req.body.turnId.trim().slice(0,64):'';
    const existing=readAloudControllers.get(key);
    if(existing){
        if(!turnId||!existing.turnId||existing.turnId!==turnId){
            for(const prev of existing.controllers)prev.abort();
            existing.controllers.clear();
            existing.turnId=turnId||null;
        }else if(existing.controllers.size>=3){
            const oldest=existing.controllers.values().next().value;
            if(oldest){oldest.abort();existing.controllers.delete(oldest);}
        }
    }
    const group=existing&&readAloudControllers.get(key)===existing?existing:{turnId:turnId||null,controllers:new Set()};
    if(!existing){readAloudControllers.set(key,group);}
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
    group.controllers.add(controller);
    const onClose=()=>{if(!res.writableEnded)controller.abort();};res.on('close',onClose);
    try{
        const stream=await runWithTenant(tenant,()=>fishTts.synthesizeFishStream({
            text:req.body?.text,
            voice:req.body?.voice,
            user:req.user,
            format:req.body?.format,
            signal:controller.signal
        }));
        if(res.destroyed||controller.signal.aborted)return;
        res.setHeader('Content-Type',stream.mimeType||'audio/mpeg');
        res.setHeader('X-Speech-Provider',stream.provider||'fish-audio');
        res.setHeader('X-Speech-Model',String(stream.model||''));
        res.setHeader('X-Speech-Voice',String(stream.voiceId||''));
        res.setHeader('X-Speech-Voice-Name',encodeURIComponent(String(stream.voiceName||'')));
        res.write(stream.firstChunk);
        for await(const chunk of stream.rest()){
            if(res.destroyed||controller.signal.aborted)break;
            res.write(chunk);
        }
        if(!res.writableEnded)res.end();
    }catch(error){
        const code=String(error?.code||'');
        const canFallback=!controller.signal.aborted&&!res.headersSent&&req.body?.fallback!==false
            &&!['VOICE_CREATOR_FORBIDDEN','AI_SPEECH_SYNTHESIS_EMPTY','FISH_AUDIO_NOT_CONFIGURED'].includes(code);
        if(canFallback){
            try{
                const fallbackText=fishTts.cleanReadAloudText(req.body?.text);
                const result=await runWithTenant(tenant,()=>speech.synthesizeSpeech({
                    text:fallbackText,
                    language:req.body?.language,
                    signal:controller.signal
                }));
                if(!res.destroyed&&!res.headersSent){
                    res.setHeader('Content-Type',result.mimeType||'audio/wav');
                    res.setHeader('X-Speech-Provider','fallback-tts');
                    res.setHeader('X-Speech-Model',String(result.model||''));
                    res.setHeader('X-Speech-Voice',String(result.voice||''));
                    res.send(result.audio);
                    return;
                }
            }catch(_fallbackErr){ /* keep original Fish Audio error below */ }
        }
        if(!res.destroyed&&!res.headersSent){
            const status=controller.signal.aborted?504:(error?.statusCode||502);
            res.status(status).json({
                code:controller.signal.aborted?'AI_SPEECH_TIMEOUT':(code||'FISH_AUDIO_FAILED'),
                error:controller.signal.aborted?'语音合成超时，请重试':(error?.statusCode?error.message:'语音朗读合成失败，请稍后重试')
            });
        }else if(!res.writableEnded){
            res.end();
        }
    }finally{
        clearTimeout(timer);
        group.controllers.delete(controller);
        if(readAloudControllers.get(key)===group&&group.controllers.size===0)readAloudControllers.delete(key);
        res.off('close',onClose);
    }
});
router.post('/synthesize',async(req,res)=>{
    const tenant=getTenantId(),key=`${tenant}::${req.user.username}`;
    const turnId=typeof req.body?.turnId==='string'?req.body.turnId.trim().slice(0,64):'';
    const existing=ttsControllers.get(key);
    if(existing){
        if(!turnId||!existing.turnId||existing.turnId!==turnId){
            for(const prev of existing.controllers)prev.abort();
            existing.controllers.clear();
            existing.turnId=turnId||null;
        }else if(existing.controllers.size>=4){
            const oldest=existing.controllers.values().next().value;
            if(oldest){oldest.abort();existing.controllers.delete(oldest);}
        }
    }
    const group=existing&&ttsControllers.get(key)===existing?existing:{turnId:turnId||null,controllers:new Set()};
    if(!existing){ttsControllers.set(key,group);}
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
    group.controllers.add(controller);
    const onClose=()=>{if(!res.writableEnded)controller.abort();};res.on('close',onClose);
    try{
        const input={text:req.body?.text,voice:req.body?.voice,language:req.body?.language};
        const result=await runWithTenant(tenant,async()=>{
            // 带 turnId 的是语音对话里的一句句话，照原文念
            const full=fishTts.cleanReadAloudText(input.text,6000);
            if(!turnId&&full.length>MAX_WHOLE_READ_CHARS)input.text=await shortener.briefAgentReply({reply:full,signal:controller.signal});
            // 和小设备、网页朗读同一套 Fish Audio；没开放、没密钥或出错时才用云端模型的语音
            try{
                return await fishTts.synthesizeFishAudio({...input,user:req.user,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
            }catch(error){
                if(controller.signal.aborted||error?.code==='AI_SPEECH_SYNTHESIS_EMPTY')throw error;
                if(!['VOICE_CREATOR_FORBIDDEN','FISH_AUDIO_NOT_CONFIGURED'].includes(error?.code))console.warn('[ai-speech] Fish Audio failed, using the cloud voice:',error?.message);
            }
            return speech.synthesizeSpeech({...input,signal:controller.signal});
        });
        if(!res.destroyed){
            res.setHeader('Content-Type',result.mimeType||'audio/wav');
            res.setHeader('X-Speech-Provider',String(result.provider||'fallback-tts'));
            res.setHeader('X-Speech-Model',String(result.model||''));
            res.setHeader('X-Speech-Voice',encodeURIComponent(String(result.voice||'')));
            res.send(result.audio);
        }
    }catch(error){
        const known=String(error.code||'').startsWith('AI_SPEECH_')&&error.statusCode;
        if(!res.destroyed){
            // 不用 502/504：外网入口会把这两种回复换成它自己的英文网页，手机就看不到下面的中文说明
            const status=controller.signal.aborted?503:known?error.statusCode:503;
            res.status(status===502||status===504?503:status).json({
                code:controller.signal.aborted?'AI_SPEECH_TIMEOUT':known?error.code:'AI_SPEECH_SYNTHESIS_FAILED',
                error:controller.signal.aborted?'语音合成超时，请重试':known?error.message:'语音朗读暂时不可用，请稍后再试'
            });
        }
    }finally{
        clearTimeout(timer);
        group.controllers.delete(controller);
        if(ttsControllers.get(key)===group&&group.controllers.size===0)ttsControllers.delete(key);
        res.off('close',onClose);
    }
});
router.post('/',(req,res,next)=>{
    const tenant=getTenantId(),key=`${tenant}::${req.user.username}`;
    if(active.has(key))return res.status(429).json({code:'AI_SPEECH_BUSY',error:'当前录音正在识别，请稍候'});
    active.add(key);res.once('close',()=>active.delete(key));
    multer({storage:multer.memoryStorage(),limits:{fileSize:speech.MAX_BYTES,files:1,fields:1,fieldSize:30}}).single('audio')(req,res,error=>runWithTenant(tenant,()=>{
        if(error)return res.status(400).json({code:'AI_SPEECH_UPLOAD',error:'录音上传失败，单次上限 8MB'});
        next();
    }));
},async(req,res)=>{
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),75000);
    const onClose=()=>{if(!res.writableEnded)controller.abort();};res.on('close',onClose);
    try{speech.audioType(req.file);const result=await speech.recognize({file:req.file,signal:controller.signal});if(!res.destroyed)res.json(result);}
    catch(error){const known=String(error.code||'').startsWith('AI_SPEECH_')&&error.statusCode;if(!res.destroyed)res.status(controller.signal.aborted?504:known?error.statusCode:502).json({code:controller.signal.aborted?'AI_SPEECH_TIMEOUT':known?error.code:'AI_SPEECH_FAILED',error:controller.signal.aborted?'语音识别超时，请重试':known?error.message:'语音识别失败，请稍后重试；原草稿已保留'});}
    finally{clearTimeout(timer);res.off('close',onClose);}
});
module.exports=router;
