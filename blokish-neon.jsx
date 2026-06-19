import { useState, useCallback, useRef, useEffect } from "react";

// ─── CONSTANTS ────────────────────────────────────────────────────────────────
const BOARD = 20;
const CELL = 24;
const BOARD_PX = BOARD * CELL;

// Player colors: Neon palette (index 0–3)
const PLAYER_COLORS = ["#ff2d78", "#00f0ff", "#aaff00", "#ff8800"];
const PLAYER_GLOW   = ["#ff2d7888", "#00f0ff88", "#aaff0088", "#ff880088"];
const PLAYER_NAMES  = ["NOVA", "CRYO", "VOLT", "BLAZE"];
const PLAYER_CORNERS = [[0,0],[BOARD-1,0],[BOARD-1,BOARD-1],[0,BOARD-1]]; // [col,row]

// Cell states in board grid:
// 0 = empty, 1 = seed (diagonal anchor), 10+p = placed by player p+1 (value 10,11,12,13)
// We encode: empty=0, seed_p=-(p+1), placed_p=(p+1)*10

// ─── ALL 21 BLOKUS PIECES ─────────────────────────────────────────────────────
// Each piece: { id, cells: [[dr,dc],...] } relative to origin [0,0]
const PIECE_DEFS = [
  // Monomino
  { id:"O1",  cells:[[0,0]] },
  // Domino
  { id:"I2",  cells:[[0,0],[0,1]] },
  // Triominoes
  { id:"I3",  cells:[[0,0],[0,1],[0,2]] },
  { id:"L3",  cells:[[0,0],[0,1],[1,1]] },
  // Tetrominoes
  { id:"O4",  cells:[[0,0],[1,0],[0,1],[1,1]] },
  { id:"I4",  cells:[[0,0],[0,1],[0,2],[0,3]] },
  { id:"L4",  cells:[[0,0],[0,1],[0,2],[1,2]] },
  { id:"S4",  cells:[[1,0],[1,1],[0,1],[0,2]] },
  { id:"T4",  cells:[[0,0],[1,0],[2,0],[1,1]] },
  // Pentominoes
  { id:"I5",  cells:[[0,0],[0,1],[0,2],[0,3],[0,4]] },
  { id:"L5",  cells:[[0,0],[0,1],[0,2],[0,3],[1,3]] },
  { id:"Y5",  cells:[[0,0],[0,1],[1,1],[0,2],[0,3]] },
  { id:"N5",  cells:[[1,0],[1,1],[0,1],[0,2],[0,3]] },
  { id:"P5",  cells:[[0,0],[1,0],[0,1],[1,1],[0,2]] },
  { id:"T5",  cells:[[0,0],[1,0],[2,0],[1,1],[1,2]] },
  { id:"U5",  cells:[[0,0],[2,0],[0,1],[1,1],[2,1]] },
  { id:"V5",  cells:[[0,0],[0,1],[0,2],[1,2],[2,2]] },
  { id:"W5",  cells:[[0,0],[0,1],[1,1],[1,2],[2,2]] },
  { id:"X5",  cells:[[1,0],[0,1],[1,1],[2,1],[1,2]] },
  { id:"F5",  cells:[[1,0],[2,0],[0,1],[1,1],[1,2]] },
  { id:"Z5",  cells:[[0,0],[1,0],[1,1],[1,2],[2,2]] },
];

// ─── PIECE TRANSFORMS ─────────────────────────────────────────────────────────
function rotateCW(cells) {
  // 90° clockwise: [r,c] → [c, -r] then normalize
  const rotated = cells.map(([r,c]) => [c, -r]);
  return normalize(rotated);
}
function flipH(cells) {
  const flipped = cells.map(([r,c]) => [r, -c]);
  return normalize(flipped);
}
function normalize(cells) {
  const minR = Math.min(...cells.map(([r])=>r));
  const minC = Math.min(...cells.map(([,c])=>c));
  return cells.map(([r,c]) => [r-minR, c-minC]);
}
function cellsKey(cells) {
  return cells.map(([r,c])=>`${r},${c}`).sort().join("|");
}
function uniqueOrientations(cells) {
  const seen = new Set();
  const results = [];
  let cur = normalize(cells);
  for (let f=0; f<2; f++) {
    for (let r=0; r<4; r++) {
      const k = cellsKey(cur);
      if (!seen.has(k)) { seen.add(k); results.push(cur.map(x=>[...x])); }
      cur = rotateCW(cur);
    }
    cur = flipH(cur);
  }
  return results;
}

// ─── BOARD LOGIC ──────────────────────────────────────────────────────────────
function emptyBoard() {
  return Array.from({length:BOARD}, () => Array(BOARD).fill(0));
  // board[row][col]: 0=empty, 1-4=placed by player 1-4, negative=blocked adjacent
}

function getSeeds(board, player) {
  // Corners player can start from + diagonal neighbors of existing pieces
  const seeds = new Set();
  const p = player + 1;
  // Check if player has placed anything
  let hasPlaced = false;
  for (let r=0; r<BOARD; r++) for (let c=0; c<BOARD; c++) if (board[r][c]===p) { hasPlaced=true; break; }
  if (!hasPlaced) {
    const [cc, cr] = PLAYER_CORNERS[player];
    seeds.add(`${cr},${cc}`);
    return seeds;
  }
  // Diagonal neighbors of own cells that are empty and not adjacent to own cells
  for (let r=0; r<BOARD; r++) {
    for (let c=0; c<BOARD; c++) {
      if (board[r][c] === p) {
        for (const [dr,dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) {
          const nr=r+dr, nc=c+dc;
          if (nr<0||nr>=BOARD||nc<0||nc>=BOARD) continue;
          if (board[nr][nc] !== 0) continue;
          // Must not be adjacent (side) to own cells
          let adjOwn = false;
          for (const [ar,ac] of [[-1,0],[1,0],[0,-1],[0,1]]) {
            const rr=nr+ar, cc2=nc+ac;
            if (rr>=0&&rr<BOARD&&cc2>=0&&cc2<BOARD&&board[rr][cc2]===p) { adjOwn=true; break; }
          }
          if (!adjOwn) seeds.add(`${nr},${nc}`);
        }
      }
    }
  }
  return seeds;
}

function canPlace(board, player, cells, originR, originC) {
  const p = player + 1;
  const seeds = getSeeds(board, player);
  let touchesSeed = false;
  for (const [dr,dc] of cells) {
    const r = originR+dr, c = originC+dc;
    if (r<0||r>=BOARD||c<0||c>=BOARD) return false;
    if (board[r][c] !== 0) return false;
    // Must not be adjacent (side) to own pieces
    for (const [ar,ac] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      const nr=r+ar, nc=c+ac;
      if (nr>=0&&nr<BOARD&&nc>=0&&nc<BOARD&&board[nr][nc]===p) return false;
    }
    if (seeds.has(`${r},${c}`)) touchesSeed = true;
  }
  return touchesSeed;
}

function placeOnBoard(board, player, cells, originR, originC) {
  const newBoard = board.map(row=>[...row]);
  const p = player+1;
  for (const [dr,dc] of cells) {
    newBoard[originR+dr][originC+dc] = p;
  }
  return newBoard;
}

function hasAnyMove(board, player, pieces) {
  for (const piece of pieces) {
    const orients = uniqueOrientations(piece.cells);
    for (const cells of orients) {
      for (let r=0; r<BOARD; r++) {
        for (let c=0; c<BOARD; c++) {
          if (canPlace(board, player, cells, r, c)) return true;
        }
      }
    }
  }
  return false;
}

// ─── AI (greedy: maximize cells placed + seeds blocked) ───────────────────────
function aiMove(board, player, pieces) {
  let best = null, bestScore = -Infinity;
  // Try each piece
  for (const piece of pieces) {
    const orients = uniqueOrientations(piece.cells);
    for (const cells of orients) {
      for (let r=0; r<BOARD; r++) {
        for (let c=0; c<BOARD; c++) {
          if (canPlace(board, player, cells, r, c)) {
            // Score: piece size + number of new diagonal seeds created
            const nb = placeOnBoard(board, player, cells, r, c);
            const seedsBefore = getSeeds(board, player).size;
            const seedsAfter = getSeeds(nb, player).size;
            const score = cells.length * 10 + (seedsAfter - seedsBefore) - Math.random()*2;
            if (score > bestScore) {
              bestScore = score;
              best = { piece, cells, r, c };
            }
          }
        }
      }
    }
  }
  return best;
}

// ─── COMPONENT ────────────────────────────────────────────────────────────────
export default function BlokishNeon() {
  const [screen, setScreen] = useState("menu"); // menu | game | over
  const [board, setBoard] = useState(emptyBoard());
  const [playerPieces, setPlayerPieces] = useState([]); // [pieces[], pieces[], ...]
  const [currentPlayer, setCurrentPlayer] = useState(0);
  const [selectedPiece, setSelectedPiece] = useState(null); // {piece, cells (current orient)}
  const [orientation, setOrientation] = useState(0); // rotation index
  const [flipped, setFlipped] = useState(false);
  const [scores, setScores] = useState([0,0,0,0]);
  const [over, setOver] = useState([false,false,false,false]);
  const [hoveredCell, setHoveredCell] = useState(null);
  const [numAI, setNumAI] = useState(3); // how many AI players (3 = vs 3 AIs)
  const [msg, setMsg] = useState("");
  const aiTimerRef = useRef(null);

  const initGame = useCallback(() => {
    setBoard(emptyBoard());
    setScores([0,0,0,0]);
    setOver([false,false,false,false]);
    setCurrentPlayer(0);
    setSelectedPiece(null);
    setOrientation(0);
    setFlipped(false);
    setHoveredCell(null);
    setMsg("");
    setPlayerPieces([0,1,2,3].map(() =>
      PIECE_DEFS.map(p => ({ ...p, cells: p.cells.map(x=>[...x]) }))
    ));
    setScreen("game");
  }, []);

  // Current orient cells
  const getOrientedCells = useCallback((piece, rot, flip) => {
    if (!piece) return [];
    let cells = piece.cells.map(x=>[...x]);
    if (flip) cells = flipH(cells);
    for (let i=0; i<rot; i++) cells = rotateCW(cells);
    return cells;
  }, []);

  const orientedCells = selectedPiece
    ? getOrientedCells(selectedPiece, orientation, flipped)
    : [];

  // Preview set
  const previewSet = new Set();
  if (hoveredCell && orientedCells.length > 0) {
    for (const [dr,dc] of orientedCells) {
      previewSet.add(`${hoveredCell[0]+dr},${hoveredCell[1]+dc}`);
    }
  }

  // Seeds for current player
  const seeds = screen === "game" ? getSeeds(board, currentPlayer) : new Set();

  // Check if preview is valid
  const previewValid = hoveredCell && orientedCells.length > 0
    ? canPlace(board, currentPlayer, orientedCells, hoveredCell[0], hoveredCell[1])
    : false;

  // Handle cell click
  const handleCellClick = useCallback((r, c) => {
    if (!selectedPiece || currentPlayer < numAI ? false : currentPlayer >= numAI ? false : true) return;
    // Human is player 0 only if numAI=3, or players 0...(3-numAI) if fewer AIs
    const humanPlayers = 4 - numAI;
    if (currentPlayer >= humanPlayers) return; // AI's turn
    if (!selectedPiece) { setMsg("Select a piece first!"); return; }
    if (!canPlace(board, currentPlayer, orientedCells, r, c)) {
      setMsg("❌ Invalid placement!");
      setTimeout(()=>setMsg(""),1200);
      return;
    }
    const nb = placeOnBoard(board, currentPlayer, orientedCells, r, c);
    setBoard(nb);
    const np = playerPieces.map((pp,pi) =>
      pi===currentPlayer ? pp.filter(p=>p.id!==selectedPiece.id) : pp
    );
    setPlayerPieces(np);
    const newScores = [...scores];
    newScores[currentPlayer] += orientedCells.length;
    setScores(newScores);
    setSelectedPiece(null);
    setOrientation(0);
    setFlipped(false);
    advanceTurn(currentPlayer, nb, np, newScores);
  }, [selectedPiece, currentPlayer, orientedCells, board, playerPieces, scores, numAI]);

  function advanceTurn(from, bd, pp, sc) {
    let next = (from+1)%4;
    const newOver = [...over];
    // Check if players have moves
    for (let i=0; i<4; i++) {
      if (!newOver[i] && pp[i].length === 0) newOver[i] = true;
      if (!newOver[i] && !hasAnyMove(bd, i, pp[i])) newOver[i] = true;
    }
    setOver(newOver);
    if (newOver.every(o=>o)) { setScreen("over"); return; }
    while (newOver[next]) next = (next+1)%4;
    setCurrentPlayer(next);
  }

  // AI turn effect
  useEffect(() => {
    if (screen !== "game") return;
    const humanPlayers = 4 - numAI;
    if (currentPlayer < humanPlayers) return;
    if (over[currentPlayer]) return;
    aiTimerRef.current = setTimeout(() => {
      const move = aiMove(board, currentPlayer, playerPieces[currentPlayer]);
      if (!move) {
        const newOver = [...over]; newOver[currentPlayer] = true;
        setOver(newOver);
        let next = (currentPlayer+1)%4;
        const tempOver = newOver;
        if (tempOver.every(o=>o)) { setScreen("over"); return; }
        while (tempOver[next]) next=(next+1)%4;
        setCurrentPlayer(next);
        return;
      }
      const nb = placeOnBoard(board, currentPlayer, move.cells, move.r, move.c);
      setBoard(nb);
      const np = playerPieces.map((pp,pi) =>
        pi===currentPlayer ? pp.filter(p=>p.id!==move.piece.id) : pp
      );
      setPlayerPieces(np);
      const newScores=[...scores];
      newScores[currentPlayer]+=move.cells.length;
      setScores(newScores);
      advanceTurn(currentPlayer, nb, np, newScores);
    }, 400);
    return () => clearTimeout(aiTimerRef.current);
  }, [currentPlayer, screen, board, playerPieces, over, scores, numAI]);

  // Keyboard controls
  useEffect(() => {
    if (screen !== "game") return;
    function onKey(e) {
      if (e.key === "r" || e.key === "R") setOrientation(o=>(o+1)%4);
      if (e.key === "f" || e.key === "F") setFlipped(f=>!f);
      if (e.key === "Escape") setSelectedPiece(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [screen]);

  const humanPlayers = 4 - numAI;
  const isHumanTurn = currentPlayer < humanPlayers;

  // ── RENDER ──────────────────────────────────────────────────────────────────
  if (screen === "menu") return <Menu onStart={(ai)=>{ setNumAI(ai); setTimeout(initGame, 50); }} />;
  if (screen === "over") return <GameOver scores={scores} onRestart={()=>setScreen("menu")} />;

  return (
    <div style={{
      display:"flex", flexDirection:"column", alignItems:"center",
      background:"#050510", minHeight:"100vh", padding:"12px 8px",
      fontFamily:"monospace", color:"#fff", userSelect:"none",
    }}>
      {/* Header */}
      <div style={{display:"flex", gap:16, marginBottom:10, alignItems:"center"}}>
        <span style={{fontSize:20, fontWeight:"bold", letterSpacing:4, background:"linear-gradient(135deg,#00f0ff,#cc44ff)", WebkitBackgroundClip:"text", WebkitTextFillColor:"transparent"}}>
          BLOKISH
        </span>
        <span style={{fontSize:11, color:"#555577", letterSpacing:2}}>NEON EDITION</span>
      </div>

      {/* Score bar */}
      <div style={{display:"flex", gap:8, marginBottom:10}}>
        {[0,1,2,3].map(p=>(
          <div key={p} style={{
            padding:"4px 10px", borderRadius:6,
            border:`1.5px solid ${PLAYER_COLORS[p]}`,
            background: currentPlayer===p ? PLAYER_COLORS[p]+"22" : "transparent",
            boxShadow: currentPlayer===p ? `0 0 12px ${PLAYER_COLORS[p]}88` : "none",
            transition:"all 0.3s",
            opacity: over[p] ? 0.4 : 1,
          }}>
            <div style={{fontSize:9, color:PLAYER_COLORS[p], letterSpacing:2}}>{PLAYER_NAMES[p]} {p<humanPlayers?"👤":"🤖"}</div>
            <div style={{fontSize:16, fontWeight:"bold", color:PLAYER_COLORS[p]}}>{scores[p]}</div>
          </div>
        ))}
      </div>

      {/* Turn indicator */}
      <div style={{
        fontSize:11, letterSpacing:3, marginBottom:8,
        color: isHumanTurn ? PLAYER_COLORS[currentPlayer] : "#555577",
        textShadow: isHumanTurn ? `0 0 10px ${PLAYER_COLORS[currentPlayer]}` : "none",
      }}>
        {over[currentPlayer] ? "⬛ SKIPPED" : isHumanTurn ? `▶ YOUR TURN — ${PLAYER_NAMES[currentPlayer]}` : `⚡ AI THINKING — ${PLAYER_NAMES[currentPlayer]}`}
        {msg && <span style={{color:"#ff2d78", marginLeft:12}}>{msg}</span>}
      </div>

      <div style={{display:"flex", gap:12, alignItems:"flex-start"}}>
        {/* Board */}
        <div style={{position:"relative"}}>
          <div style={{
            display:"grid",
            gridTemplateColumns:`repeat(${BOARD}, ${CELL}px)`,
            gap:0,
            border:"1.5px solid #00f0ff33",
            boxShadow:"0 0 30px #00f0ff22, 0 0 60px #cc44ff11",
            borderRadius:4,
            overflow:"hidden",
          }}
            onMouseLeave={()=>setHoveredCell(null)}
          >
            {Array.from({length:BOARD}, (_,r) =>
              Array.from({length:BOARD}, (_,c) => {
                const val = board[r][c];
                const pIdx = val>0 ? val-1 : -1;
                const isPreview = previewSet.has(`${r},${c}`);
                const isSeed = seeds.has(`${r},${c}`);
                return (
                  <div key={`${r},${c}`}
                    style={{
                      width:CELL, height:CELL,
                      background: pIdx>=0
                        ? PLAYER_COLORS[pIdx]
                        : isPreview
                          ? (previewValid ? PLAYER_COLORS[currentPlayer]+"88" : "#ff000055")
                          : isSeed && isHumanTurn
                            ? PLAYER_COLORS[currentPlayer]+"22"
                            : (r+c)%2===0 ? "#0a0a1e" : "#08081a",
                      boxShadow: pIdx>=0 ? `inset 0 0 6px ${PLAYER_GLOW[pIdx]}, 0 0 2px ${PLAYER_GLOW[pIdx]}` : "none",
                      border: pIdx>=0 ? "none" : "0.5px solid #ffffff08",
                      cursor: isHumanTurn && selectedPiece ? "crosshair" : "default",
                      transition:"background 0.05s",
                      position:"relative",
                    }}
                    onMouseEnter={()=>{ if(isHumanTurn&&selectedPiece) setHoveredCell([r,c]); }}
                    onClick={()=>handleCellClick(r,c)}
                  >
                    {pIdx>=0 && (
                      <div style={{
                        position:"absolute", inset:1,
                        background:`linear-gradient(135deg, ${PLAYER_COLORS[pIdx]}cc, ${PLAYER_COLORS[pIdx]}88)`,
                        borderRadius:2,
                      }}/>
                    )}
                    {isSeed && isHumanTurn && pIdx<0 && !isPreview && (
                      <div style={{
                        position:"absolute", inset:"30%",
                        borderRadius:"50%",
                        background:PLAYER_COLORS[currentPlayer],
                        opacity:0.5,
                      }}/>
                    )}
                  </div>
                );
              })
            )}
          </div>
          {/* Corner labels */}
          {[0,1,2,3].map(p=>{
            const [cc,cr]=PLAYER_CORNERS[p];
            return <div key={p} style={{
              position:"absolute",
              top: cr===0 ? -14 : "auto",
              bottom: cr!==0 ? -14 : "auto",
              left: cc===0 ? 0 : "auto",
              right: cc!==0 ? 0 : "auto",
              fontSize:8, color:PLAYER_COLORS[p], letterSpacing:1, opacity:0.7,
            }}>{PLAYER_NAMES[p]}</div>;
          })}
        </div>

        {/* Right panel: piece selector */}
        {isHumanTurn && (
          <div style={{display:"flex", flexDirection:"column", gap:8, maxHeight:BOARD_PX+4, overflowY:"auto"}}>
            <div style={{fontSize:9, letterSpacing:2, color:"#555577", textAlign:"center"}}>PIECES</div>
            <div style={{fontSize:9, color:"#333355", textAlign:"center"}}>R=rotate F=flip</div>
            <div style={{display:"flex", flexDirection:"column", gap:4}}>
              {playerPieces[currentPlayer]?.map(piece => {
                const isSel = selectedPiece?.id === piece.id;
                const displayCells = isSel
                  ? getOrientedCells(piece, orientation, flipped)
                  : piece.cells;
                const maxR = Math.max(...displayCells.map(([r])=>r))+1;
                const maxC = Math.max(...displayCells.map(([,c])=>c))+1;
                const mini = 9;
                return (
                  <div key={piece.id}
                    style={{
                      padding:4,
                      border:`1.5px solid ${isSel ? PLAYER_COLORS[currentPlayer] : "#ffffff15"}`,
                      borderRadius:5,
                      background: isSel ? PLAYER_COLORS[currentPlayer]+"22" : "#0a0a1e",
                      cursor:"pointer",
                      boxShadow: isSel ? `0 0 10px ${PLAYER_GLOW[currentPlayer]}` : "none",
                      transition:"all 0.15s",
                    }}
                    onClick={()=>{
                      if(isSel) { setOrientation(o=>(o+1)%4); }
                      else { setSelectedPiece(piece); setOrientation(0); setFlipped(false); }
                    }}
                  >
                    <div style={{fontSize:7, color:PLAYER_COLORS[currentPlayer], opacity:0.7, marginBottom:2, letterSpacing:1}}>{piece.id}</div>
                    <div style={{
                      position:"relative",
                      width:maxC*mini, height:maxR*mini,
                      minWidth:mini*3, minHeight:mini,
                    }}>
                      {displayCells.map(([r,c],i)=>(
                        <div key={i} style={{
                          position:"absolute",
                          left:c*mini, top:r*mini,
                          width:mini-1, height:mini-1,
                          background:PLAYER_COLORS[currentPlayer],
                          borderRadius:1,
                          boxShadow:`0 0 3px ${PLAYER_GLOW[currentPlayer]}`,
                        }}/>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            <div style={{display:"flex", gap:4, marginTop:4}}>
              <button
                style={{flex:1,padding:"4px 2px",fontSize:9,fontFamily:"monospace",background:"transparent",border:`1px solid #ffffff22`,color:"#aaa",borderRadius:4,cursor:"pointer"}}
                onClick={()=>setOrientation(o=>(o+1)%4)}>↻ ROT</button>
              <button
                style={{flex:1,padding:"4px 2px",fontSize:9,fontFamily:"monospace",background:"transparent",border:`1px solid #ffffff22`,color:"#aaa",borderRadius:4,cursor:"pointer"}}
                onClick={()=>setFlipped(f=>!f)}>⇄ FLIP</button>
            </div>
            {selectedPiece && (
              <button
                style={{padding:"4px",fontSize:9,fontFamily:"monospace",background:"transparent",border:`1px solid #ff2d7844`,color:"#ff2d78",borderRadius:4,cursor:"pointer"}}
                onClick={()=>{setSelectedPiece(null);setMsg("");}}>✕ DESEL</button>
            )}
            <button
              style={{padding:"4px",fontSize:9,fontFamily:"monospace",background:"transparent",border:`1px solid #ffffff22`,color:"#666",borderRadius:4,cursor:"pointer",marginTop:4}}
              onClick={()=>{
                // Skip turn
                const newOver=[...over];
                if(!hasAnyMove(board,currentPlayer,playerPieces[currentPlayer])) newOver[currentPlayer]=true;
                setOver(newOver);
                let next=(currentPlayer+1)%4;
                if(newOver.every(o=>o)){setScreen("over");return;}
                while(newOver[next])next=(next+1)%4;
                setCurrentPlayer(next);
                setSelectedPiece(null);
              }}>PASS</button>
          </div>
        )}
      </div>

      {/* Instructions */}
      <div style={{marginTop:10, fontSize:9, color:"#333355", letterSpacing:1, textAlign:"center", lineHeight:2}}>
        CLICK PIECE → HOVER BOARD → CLICK TO PLACE &nbsp;|&nbsp; R=ROTATE &nbsp;|&nbsp; F=FLIP &nbsp;|&nbsp; ESC=DESELECT
      </div>
    </div>
  );
}

// ─── MENU ─────────────────────────────────────────────────────────────────────
function Menu({ onStart }) {
  const [ai, setAi] = useState(3);
  return (
    <div style={{
      display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center",
      minHeight:"100vh", background:"#050510", fontFamily:"monospace", color:"#fff", gap:20,
    }}>
      {/* Stars */}
      <div style={{position:"fixed",inset:0,pointerEvents:"none",overflow:"hidden"}}>
        {Array.from({length:80}).map((_,i)=>(
          <div key={i} style={{
            position:"absolute",
            left:`${(i*137.5)%100}%`, top:`${(i*97.3)%100}%`,
            width: i%7===0?3:1.5, height: i%7===0?3:1.5,
            borderRadius:"50%",
            background:`rgba(255,255,255,${0.3+(i%5)*0.1})`,
          }}/>
        ))}
      </div>
      <div style={{fontSize:10, letterSpacing:8, color:"#cc44ff", textTransform:"uppercase"}}>✦ neon edition ✦</div>
      <div style={{
        fontSize:48, fontWeight:"bold", letterSpacing:8,
        background:"linear-gradient(135deg,#00f0ff,#cc44ff,#ff2d78)",
        WebkitBackgroundClip:"text", WebkitTextFillColor:"transparent",
      }}>BLOKISH</div>

      <div style={{display:"flex", gap:8, marginTop:4}}>
        {[0,1,2,3].map(p=>(
          <div key={p} style={{
            width:32, height:32, borderRadius:4,
            background:PLAYER_COLORS[p],
            boxShadow:`0 0 12px ${PLAYER_COLORS[p]}`,
            display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:14,
          }}>
            {["◆","◈","◉","◎"][p]}
          </div>
        ))}
      </div>

      <div style={{color:"#555577", fontSize:12, maxWidth:320, textAlign:"center", lineHeight:2}}>
        Place your pieces on the 20×20 grid. Each piece must touch your own color <em>only diagonally</em>. Highest score wins!
      </div>

      <div style={{display:"flex", flexDirection:"column", alignItems:"center", gap:10}}>
        <div style={{fontSize:10, letterSpacing:2, color:"#555577"}}>NUMBER OF AI OPPONENTS</div>
        <div style={{display:"flex", gap:8}}>
          {[1,2,3].map(n=>(
            <button key={n}
              style={{
                padding:"8px 18px", fontSize:13, fontFamily:"monospace",
                background: ai===n ? "#00f0ff22" : "transparent",
                border:`1.5px solid ${ai===n?"#00f0ff":"#ffffff22"}`,
                color: ai===n ? "#00f0ff" : "#555577",
                borderRadius:6, cursor:"pointer",
                boxShadow: ai===n ? "0 0 12px #00f0ff88":"none",
              }}
              onClick={()=>setAi(n)}>{n} AI{n>1?"s":""}</button>
          ))}
        </div>
        <div style={{fontSize:9, color:"#333355"}}>
          {ai===3?"Solo vs 3 AIs":ai===2?"2 Humans vs 2 AIs":"3 Humans vs 1 AI"}
        </div>
      </div>

      <button
        style={{
          marginTop:8, padding:"14px 48px", fontSize:16, fontFamily:"monospace",
          fontWeight:"bold", letterSpacing:4,
          background:"transparent", border:"2px solid #00f0ff",
          color:"#00f0ff", borderRadius:8, cursor:"pointer",
          boxShadow:"0 0 20px #00f0ff88",
        }}
        onClick={()=>onStart(ai)}>▶ START GAME</button>

      <div style={{fontSize:9, color:"#222244", letterSpacing:2, marginTop:8}}>
        INSPIRED BY BLOKUS · BASED ON BLOKISH OPEN SOURCE
      </div>
    </div>
  );
}

// ─── GAME OVER ────────────────────────────────────────────────────────────────
function GameOver({ scores, onRestart }) {
  const winner = scores.indexOf(Math.max(...scores));
  return (
    <div style={{
      display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center",
      minHeight:"100vh", background:"#050510", fontFamily:"monospace", color:"#fff", gap:16,
    }}>
      <div style={{fontSize:10, letterSpacing:6, color:"#cc44ff"}}>✦ GAME OVER ✦</div>
      <div style={{
        fontSize:32, fontWeight:"bold", letterSpacing:4,
        color:PLAYER_COLORS[winner], textShadow:`0 0 20px ${PLAYER_COLORS[winner]}`,
      }}>
        {PLAYER_NAMES[winner]} WINS!
      </div>
      <div style={{display:"flex", flexDirection:"column", gap:8, marginTop:8}}>
        {[...scores.map((s,i)=>({s,i}))].sort((a,b)=>b.s-a.s).map(({s,i},rank)=>(
          <div key={i} style={{
            display:"flex", gap:12, alignItems:"center",
            padding:"8px 20px", borderRadius:8,
            border:`1.5px solid ${PLAYER_COLORS[i]}`,
            background: rank===0 ? PLAYER_COLORS[i]+"22":"transparent",
          }}>
            <span style={{fontSize:12, color:"#555577"}}>#{rank+1}</span>
            <span style={{fontSize:14, color:PLAYER_COLORS[i], letterSpacing:2, minWidth:60}}>{PLAYER_NAMES[i]}</span>
            <span style={{fontSize:20, fontWeight:"bold", color:PLAYER_COLORS[i]}}>{s}</span>
            <span style={{fontSize:9, color:"#555577"}}>pts</span>
          </div>
        ))}
      </div>
      <button
        style={{
          marginTop:16, padding:"12px 40px", fontSize:14, fontFamily:"monospace",
          fontWeight:"bold", letterSpacing:4,
          background:"transparent", border:"2px solid #00f0ff",
          color:"#00f0ff", borderRadius:8, cursor:"pointer",
          boxShadow:"0 0 16px #00f0ff88",
        }}
        onClick={onRestart}>⌂ MAIN MENU</button>
    </div>
  );
}
