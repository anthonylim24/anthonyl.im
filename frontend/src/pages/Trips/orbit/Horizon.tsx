import { useId } from "react"
import type { Chapter } from "./VoyageNav"

const palettes = {
  dream:["#113756","#52728f","#ec8c74","#ffd68a","#2b465b","#13283e"],
  plan:["#11253e","#566da4","#aeaabd","#ffe1a9","#21395f","#091b33"],
  go:["#072642","#127882","#e8c889","#fff2c3","#13565e","#092936"],
  relive:["#241844","#78476e","#e58168","#ffd396","#673652","#22172f"],
}

// A cut-paper landscape plotted in layers. Peaks and reflections are
// deterministic so the illustration stays still across editor updates.
function ridge(seed:number, offset:number, height:number) {
  const wave=(x:number)=>Math.sin(seed+x*.013)*.35+Math.sin(seed*3+x*.031)*.13+Math.cos(seed+x*.077)*.064+Math.sin(seed+x*.419)*.025
  return Array.from({length:351},(_,i)=> {
    const x=i*4
    return (i?"L":"M")+x+" "+Math.round(offset-height*(wave(x)+Math.abs(x-1040)/600))
  }).join("")+"V285H0Z"
}
const ranges=[ridge(4,218,68),ridge(0,241,66),ridge(6,260,53)]

export function Horizon({chapter}:{chapter:Chapter}){
  const uid=useId().replace(/:/g,"")
  const [top,mid,base,sun,hills,deep]=palettes[chapter]
  return <svg className="voy-art" aria-hidden="true" viewBox="0 0 1400 350" preserveAspectRatio="xMaxYMid slice">
    <defs>
      <linearGradient id={uid+"sky"} x2="0" y2="1">
        <stop stopColor={top}/><stop offset=".42" stopColor={mid}/><stop offset=".71" stopColor={base}/><stop offset="1" stopColor={deep}/>
      </linearGradient>
      <radialGradient id={uid+"glow"}>
        <stop stopColor={sun} stopOpacity=".6"/><stop offset="1" stopColor={base} stopOpacity="0"/>
      </radialGradient>
      <linearGradient id={uid+"ink"}>
        <stop stopColor="#061224"/><stop offset=".4" stopColor="#07142d" stopOpacity=".78"/><stop offset=".8" stopColor="#07142d" stopOpacity="0"/>
      </linearGradient>
      <pattern id={uid+"lines"} width="3" height="3" patternUnits="userSpaceOnUse"><path d="M0 1h3" stroke="#101634" strokeOpacity=".11"/></pattern>
    </defs>
    <rect width="1400" height="350" fill={`url(#${uid}sky)`}/>
    <g fill={sun}>
      <circle cx="1060" cy="149" r="272" fill={`url(#${uid}glow)`}/>
      {Array.from({length:75},(_,i)=><circle key={i} cx={460+i*157%940} cy={i*i*137%147} r={.4+i%4*.25}/>)}
      <circle cx="1060" cy="149" r="86"/>
      <g className="voy-satellites" fill="none" stroke={sun}>
        {[112,150,215,287].map(r=><circle key={r} cx="1060" cy="149" r={r} opacity=".45" strokeWidth=".8"/>)}
        <circle cx="910" cy="149" r="5" fill={sun}/><circle cx="1275" cy="149" r="3" fill={sun}/>
      </g>
    </g>
    {ranges.map((d,i)=><path key={i} d={d} fill={i===2?deep:hills} opacity={[.5,.75,1][i]}/>)}
    <g opacity=".78" stroke={sun}>
      {Array.from({length:42},(_,i)=><path key={i} d={`M${1040+Math.sin(i*177)*i*1.9} ${286+i*1.55}h${17+i*41%51}`} opacity={1-i/54}/>)}
    </g>
    <path d="M0 350V228L560 242L822 307L920 322L650 350M1400 350V210L1222 298L1140 321L1250 350" fill={deep}/>
    {chapter === "dream" && <g fill={deep}>
      <g className="voy-sail">
        <path d="M1028 286h61l-10 6h-42zM1061 281v-63l-29 63zm4-50v50h18z"/>
        <path d="M1062 218v68" stroke={deep} strokeWidth="2"/>
        <path d="M1037 297h40m-35 5h26m-15 5h18" stroke={deep} strokeWidth="1.8" opacity=".65"/>
      </g>
      <path d="M835 255l13-31v31zm16 0v-25l8 25zm-18 3h28l-6 4h-17z"/>
    </g>}
    {chapter === "go" && <g fill={deep}>
      <path d="M1198 298l8-94h19l9 91zM1200 205v-5h31v5zm2-24 13-12 14 12z"/>
      <path d="M1206 182h19v18h-19z" fill={sun} stroke={deep} strokeWidth="4"/>
      <path d="M1215 191 860 134v105z" fill={sun} opacity=".17"/>
      <path d="M1215 170v-11m0 57v9m0 19v10" stroke={sun} strokeWidth="3"/>
      <path d="M1168 304v-33l12-9 18 10v27zM1233 296v-28l18-13 17 10v34z"/>
    </g>}
    {chapter === "relive" && <g fill={deep}>
      {Array.from({length:25},(_,i)=>{
        const x=1093+12*i
        const y=277-2*i-(i*73%39)
        return <g key={x}><path d={`M${x} 304V${y}l6-5 7 5V304Z`}/>
          <path d={`M${x+3} ${y+5}v3m5 3v4`} stroke={sun} opacity={i%3 ? .8 : .25} strokeWidth="2"/></g>
      })}
      <path d="M1155 276v-79l6-22 7 22v79zM1270 234v-58q15-35 30 0v58z"/>
      <path d="M1159 200v11m5-11v11m121-45v-21" stroke={sun} strokeWidth="2"/>
    </g>}
    <g fill="none" stroke={deep} strokeWidth="2" strokeLinecap="round">
      <path d="M1190 91q12 0 15 8q6-11 18-11M1240 84q8-2 12 4q4-7 10-7M1215 109q7 0 10 5q5-7 11-7"/>
    </g>
    <rect width="1400" height="350" fill={`url(#${uid}lines)`}/>
    <rect width="1400" height="350" fill={`url(#${uid}ink)`}/>
  </svg>
}
