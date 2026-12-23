/** @jest-environment node */
import {desktopPlanInputSchema,validateDesktopPlan,proposeDesktopPlan} from '../desktop-plan'
import {desktopVisionInputSchema,analyzeDesktopImage} from '../desktop-vision'

const input=desktopPlanInputSchema.parse({goal:'Abre Editor y consulta Novo',apps:[{name:'Editor',open:true,control:true,read:false}]})
const png=Buffer.alloc(33)
Buffer.from([137,80,78,71,13,10,26,10]).copy(png)
png.writeUInt32BE(13,8);png.write('IHDR',12);png.writeUInt32BE(640,16);png.writeUInt32BE(360,20);png[24]=8;png[25]=2
const image='data:image/png;base64,'+png.toString('base64')

it('accepts only permitted indexed plans and explicitly named project continuation',()=>{
 expect(validateDesktopPlan({steps:[{app:0,action:'open',projectName:'Novo',projectQuery:'pendingTasks'}]},input)).not.toBeNull()
 for(const step of [{app:1,action:'open'},{app:0,action:'shell'},{app:0,action:'capture'},{app:0,action:'open',projectName:'Another'},{app:0,action:'focus',script:'x'}]){
   expect(validateDesktopPlan({steps:[step]},input)).toBeNull()
 }
 expect(validateDesktopPlan({steps:[{app:0,action:'open',projectName:'Novo'},{app:0,action:'focus'}]},input)).toBeNull()
 expect(desktopPlanInputSchema.safeParse({...input,windowContext:'secret'}).success).toBe(false)
})
it('limits vision to a bounded inline PNG, never a URL or extra context',()=>{
 expect(desktopVisionInputSchema.safeParse({image}).success).toBe(true)
 expect(desktopVisionInputSchema.safeParse({image:'https://example.com/file.png'}).success).toBe(false)
 expect(desktopVisionInputSchema.safeParse({image,localContext:'secret'}).success).toBe(false)
 const big=Buffer.from(png);big.writeUInt32BE(641,16)
 expect(desktopVisionInputSchema.safeParse({image:'data:image/png;base64,'+big.toString('base64')}).success).toBe(false)
})
it('uses the existing model provider, validates provider responses and fails closed',async()=>{
 const saved=process.env.GROQ_API_KEY
 process.env.GROQ_API_KEY='test-only'
 const fetchMock=jest.spyOn(globalThis,'fetch').mockResolvedValueOnce(new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({steps:[{app:0,action:'open'}]})}}]})))
 try{
  expect(await proposeDesktopPlan(input,new AbortController().signal)).toEqual({steps:[{app:0,action:'open'}]})
  expect(fetchMock).toHaveBeenCalledTimes(1)
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({choices:[{message:{content:'{"steps":[{"app":0,"action":"shell"}]}'}}]})))
  expect(await proposeDesktopPlan(input,new AbortController().signal)).toBeNull()
 }finally{fetchMock.mockRestore();if(saved===undefined)delete process.env.GROQ_API_KEY;else process.env.GROQ_API_KEY=saved}
})
it('vision returns description, no action or conversation storage',async()=>{
 const saved=process.env.GEMINI_API_KEY
 process.env.GEMINI_API_KEY='test-only'
 const fetchMock=jest.spyOn(globalThis,'fetch').mockResolvedValueOnce(new Response(JSON.stringify({choices:[{message:{content:'Se ve una ventana de editor.'}}]})))
 try{
  expect(await analyzeDesktopImage(image,new AbortController().signal)).toBe('Se ve una ventana de editor.')
  expect(fetchMock).toHaveBeenCalledTimes(1)
 }finally{fetchMock.mockRestore();if(saved===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=saved}
})
