import {prepareWolfOutfit,describeWolfPreparation,wolfOutfitNeedsPreparation} from '../library/wolfSkinTransfer';
import {isWolfFitBusy,wolfFitPending} from '../library/wolfWardrobe';
import React, { useContext } from "react"
import styles from "./Appearance.module.css"
import { ViewMode, ViewContext } from "../context/ViewContext"
import { SceneContext } from "../context/SceneContext"
import CustomButton from "../components/custom-button"
import { LanguageContext } from "../context/LanguageContext"
import { SoundContext } from "../context/SoundContext"
import { AudioContext } from "../context/AudioContext"
import FileDropComponent from "../components/FileDropComponent"
import { getFileNameWithoutExtension } from "../library/utils"
import MenuTitle from "../components/MenuTitle"
import WolfAnimationPanel from "../components/WolfAnimationPanel"
import decalPicker from "../images/sticker.png"
import { TokenBox } from "../components/token-box/TokenBox"
import JsonAttributes from "../components/JsonAttributes"
import cancel from "../images/cancel.png"
import DecalGridView from "../components/decals/decalGrid"
import randomizeIcon from "../images/randomize.png"
import colorPicker from "../images/color-palette.png"
import { ChromePicker   } from 'react-color'
import RightPanel from "../components/RightPanel"
import WolfShapePanel from "../components/WolfShapePanel"
import WolfClothPanel from "../components/WolfClothPanel"
import WolfLibraryFitPanel from "../components/WolfLibraryFitPanel"
import {rememberWolfColor} from "../library/wolfOutfitPreset";
import SaleIcon from "../images/sale-icon.png"

  /**
   * @typedef {import("../library/CharacterManifestData.js").TraitModelsGroup} TraitModelsGroup
   * @typedef {import("../library/CharacterManifestData.js").ModelTrait} ModelTrait
  */

export const TraitPage ={
  TRAIT:0,
  BLEND_SHAPE:1,
  DECAL:2
}

function Appearance() {
  const { isLoading, setViewMode, setIsLoading } = React.useContext(ViewContext)
  const {
    toggleDebugMode,
    characterManager,
    animationManager,
    moveCamera,
  } = React.useContext(SceneContext)
  
  const [wardrobeNotice,setWardrobeNotice] = React.useState('');
  const [traitView, setTraitView] = React.useState(TraitPage.TRAIT)
  const [workspace,setWorkspace] = React.useState('shape');
  const randomJob=React.useRef(false);
  const [workspaceNotice,setWorkspaceNotice]=React.useState('');
  const [preparing,setPreparing]=React.useState(false);
  const [autoPrepare,setAutoPrepare]=React.useState(true);

  React.useEffect(()=>{
    if(!characterManager || !animationManager)return;
    const edit = workspace !== 'tools';
    characterManager.wolfRestPose = edit;
    animationManager.wolfRestPose = edit;
    return ()=>{characterManager.wolfRestPose=false;animationManager.wolfRestPose=false;};
  },[workspace,characterManager,animationManager]);
  React.useEffect(()=>{
    const model=characterManager?.characterModel;
    if(workspace!=='cloth'||!model)return;
    const previous=model.visible;model.visible=false;
    return ()=>{model.visible=previous;};
  },[workspace,characterManager]);
  const chooseWorkspace = async (next)=>{
    if(isLoading||randomJob.current||characterManager?.wolfSkinBusy||characterManager?.wolfPreparingOutfit)return;
    if(next==='tools'&&workspace!=='tools'&&autoPrepare&&wolfOutfitNeedsPreparation(characterManager)){
      setWorkspace('wardrobe');
      setPreparing(true);
      try{await prepareWolfOutfit(characterManager,setWorkspaceNotice);}
      catch(e){setWorkspaceNotice('Подготовка не выполнена: '+(e.message||String(e))+' Вы можете повторить или отключить авто-подготовку для сравнения.');return;}
      finally{setPreparing(false);}
    }
    if(next==='tools'&&wolfFitPending(characterManager)){setWorkspaceNotice('Подгонка ещё рассчитывается. Откройте анимации после её завершения.');return;}
    setWorkspaceNotice('');toggleDebugMode(false);
    if(next==='tools' && workspace!=='tools'){setAnimationLoadError('');setLoadedAnimationName('');}
    if(next!=='tools')animationRequest.current++;
    setWorkspace(next);
    if(next==='shape')moveCamera({targetY:.85,distance:4.15,azimuth:0});
  };

  const prepareOutfit = async()=>{
    if(preparing||isLoading||randomJob.current)return;
    setPreparing(true);
    try{const result=await prepareWolfOutfit(characterManager,setWorkspaceNotice);setWorkspaceNotice(result);}
    catch(e){setWorkspaceNotice(e.message||String(e));}
    finally{setPreparing(false);}
  };
  const { playSound } = React.useContext(SoundContext)
  const { isMute } = React.useContext(AudioContext)
  const { t } = useContext(LanguageContext)
  

  const back = () => {
    if(characterManager.wolfPreparingOutfit||characterManager.wolfSkinBusy)return;
    !isMute && playSound('backNextButton');
    characterManager.removeCurrentCharacter();
    characterManager.removeCurrentManifest();
    setViewMode(ViewMode.CREATE)
    toggleDebugMode(false);
  }

  const [jsonSelectionArray, setJsonSelectionArray] = React.useState(null)
  const [traits, setTraits] = React.useState(null)
  /**
  * @type {[TraitModelsGroup, React.Dispatch<TraitModelsGroup>]} state
  */
  const [selectedTraitGroup, setSelectedTraitGroup] = React.useState(null)
  /**
   * @type {[ModelTrait|null, React.Dispatch<ModelTrait|null>]} state
   */
  const [selectedTrait, setSelectedTrait] = React.useState(null)
  const [selectedBlendshapeTraits, setSelectedBlendshapeTraits] = React.useState({})
  const [selectedVRM, setSelectedVRM] = React.useState(null)
  const [loadedAnimationName, setLoadedAnimationName] = React.useState("");
  const [animationLoadError,setAnimationLoadError]=React.useState('');
  const animationRequest=React.useRef(0);
  const animationWorkspace=React.useRef(workspace);
  animationWorkspace.current=workspace;
  const [isPickingColor, setIsPickingColor] = React.useState(false)
  const [colorPicked, setColorPicked] = React.useState({ background: '#ffffff' })

  const next = () => {
    if(characterManager.wolfPreparingOutfit||characterManager.wolfSkinBusy)return;
    !isMute && playSound('backNextButton');
    setViewMode(ViewMode.SAVE);
    toggleDebugMode(false);
  }

  const randomize = async () => {
    if(isLoading||randomJob.current||characterManager?.wolfSkinBusy||characterManager?.wolfPreparingOutfit)return;
    if(isWolfFitBusy(characterManager)){setWorkspaceNotice('Сначала завершите текущую подгонку.');return;}
    randomJob.current=true;setIsLoading(true);setJsonSelectionArray(null);
    toggleDebugMode(false);animationRequest.current++;
    animationManager.endWolfPreview();
    characterManager.wolfRestPose=true;animationManager.wolfRestPose=true;
    setWorkspace('wardrobe');setWorkspaceNotice('');
    try{
      await characterManager.loadRandomTraits();
      const group=selectedTraitGroup?.trait;
      setSelectedTrait(group?characterManager.getCurrentTraitData(group):null);
      setSelectedVRM(group?characterManager.getCurrentTraitVRM(group):null);
      setWorkspaceNotice('Образ заменён. Подгонка выполняется в гардеробе; затем откройте анимации.');
    }catch(error){setWorkspaceNotice(error.message||String(error));}
    finally{randomJob.current=false;setIsLoading(false);}
  };

  const handleColorChange = (color) => {
    setColorPicked({ background: color.hex });
  }
  const handleChangeComplete = (color) =>{
    setColorPicked({ background: color.hex });
    characterManager.setTraitColor(selectedTraitGroup?.trait, color.hex);
    rememberWolfColor(characterManager,selectedTraitGroup?.trait,color.hex);
  } 

  const handleAnimationDrop = async (file) => {
    if(animationWorkspace.current!=='tools'){setAnimationLoadError('Откройте «Анимации и эмоции» перед импортом FBX.');return;}
    const request=++animationRequest.current;
    const animName = getFileNameWithoutExtension(file.name);
    const path = URL.createObjectURL(file);
    setAnimationLoadError('');
    const valid=()=>request===animationRequest.current&&animationWorkspace.current==='tools';
    try{
      await animationManager.loadAnimation(path,false,0,true,"",animName,valid);
      if(valid())setLoadedAnimationName(animationManager.getCurrentAnimationName());
    }catch(e){if(valid()){animationManager.startWolfPreview();setLoadedAnimationName('');setAnimationLoadError('Не удалось загрузить FBX: '+(e.message||e));}}
    finally{URL.revokeObjectURL(path);}
  }

  const handleImageDrop = (file) => {
    setIsPickingColor(false);
    if (selectedTraitGroup && selectedTraitGroup.trait != ""){
      setIsLoading(true);
      const path = URL.createObjectURL(file);
      characterManager.loadCustomTexture(selectedTraitGroup.trait, path).then(()=>{
        setIsLoading(false);
      })
    }
    else{
      console.warn("Please select a group trait first.")
    }
  }
  const handleVRMDrop = (file) =>{
    setIsPickingColor(false);
    if (selectedTraitGroup && selectedTraitGroup.trait != ""){
      setIsLoading(true);
      const path = URL.createObjectURL(file);
      characterManager.loadCustomTrait(selectedTraitGroup.trait, path).then(()=>{
        setIsLoading(false);
      })
    }
    else{
      console.warn("Please select a group trait first.")
    }
  }
  const selectTrait = (trait) => {
    if(isLoading||characterManager.wolfPreparingOutfit||characterManager.wolfSkinBusy)return;
    setWardrobeNotice('');
    if(trait.id === selectedTrait?.id && trait.collectionID === selectedTrait?.collectionID && characterManager.getCurrentTraitID(trait.traitGroup.trait)===trait.id){
      if(trait.blendshapeTraits?.length>0){
        setTraitView(TraitPage.BLEND_SHAPE);
      }
      // We already selected this trait, do nothing
      return
    }

    setIsPickingColor(false);
    setIsLoading(true);
    characterManager.loadTrait(trait.traitGroup.trait, trait.id, trait.collectionID).then(()=>{
      setIsLoading(false);
      if(characterManager.getCurrentTraitID(trait.traitGroup.trait)!==trait.id){setWardrobeNotice('Не удалось загрузить предмет. Проверьте консоль.');return;}
      if(trait.blendshapeTraits?.length>0){
        const selectedBlendshapeTrait = characterManager.getCurrentBlendShapeTraitData(trait.traitGroup.trait);
        setSelectedBlendshapeTraits(Object.entries(selectedBlendshapeTrait).reduce((acc,[key,value])=>{acc[key]=value.id;return acc},{}))
        setTraitView(TraitPage.BLEND_SHAPE);
      }
      setSelectedTrait(trait);
      setSelectedVRM(characterManager.getCurrentTraitVRM(trait.traitGroup.trait));
    }).catch(e=>{setWardrobeNotice(e.message);setIsLoading(false);})
  }
  const removeTrait = (traitGroupName) =>{
    if(characterManager.wolfPreparingOutfit||characterManager.wolfSkinBusy)return;
    setIsPickingColor(false);
    characterManager.removeTrait(traitGroupName);
    setSelectedTrait(null);
  }
  const randomTrait = (traitGroupName) =>{
    if(characterManager.wolfPreparingOutfit||characterManager.wolfSkinBusy)return;
    setIsPickingColor(false);
    setIsLoading(true);
    characterManager.loadRandomTrait(traitGroupName).then(()=>{
      setIsLoading(false);
      setSelectedTrait(characterManager.getCurrentTraitData(traitGroupName));
    })
    // set selected trait
  }
  const handleJsonDrop = (files) => {
    setIsPickingColor(false);
    const filesArray = Array.from(files);
    const jsonDataArray = [];
    const processFile = (file) => {
      return new Promise((resolve, reject) => {
        if (file && file.name.toLowerCase().endsWith('.json')) {
          const reader = new FileReader();

          // XXX Anata hack to display nft thumbs
          const thumbLocation = `${characterManager.manifestData?.getAssetsDirectory()}/anata/_thumbnails/t_${file.name.split('_')[0]}.jpg`;

          console.log(thumbLocation)
          reader.onload = function (e) {
            try {
              const jsonContent = JSON.parse(e.target.result);
              // XXX Anata hack to display nft thumbs
              jsonContent.thumb = thumbLocation;
              jsonDataArray.push(jsonContent);

              resolve(); // Resolve the promise when processing is complete
            } catch (error) {
              console.error("Error parsing the JSON file:", error);
              reject(error);
            }
          };
          reader.readAsText(file);
        }
      });
    };

    // Use Promise.all to wait for all promises to resolve
    Promise.all(filesArray.map(processFile))
    .then(() => {
      if (jsonDataArray.length > 0){
        // This code will run after all files are processed
        setJsonSelectionArray(jsonDataArray);
        setIsLoading(true);
        characterManager.loadTraitsFromNFTObject(jsonDataArray[0]).then(()=>{
          setIsLoading(false);
        })
      }
    })
    .catch((error) => {
      console.error("Error processing files:", error);
    });
  }

  const handleFilesDrop = async(files) => {
    if(characterManager.wolfPreparingOutfit||characterManager.wolfSkinBusy)return;
    const file = files[0];
    // Check if the file has the .fbx extension
    if (file && file.name.toLowerCase().endsWith('.fbx')) {
      handleAnimationDrop(file);
    } 
    if (file && (file.name.toLowerCase().endsWith('.png') || file.name.toLowerCase().endsWith('.jpg'))) {
      handleImageDrop(file);
    } 
    if (file && file.name.toLowerCase().endsWith('.vrm')) {
      handleVRMDrop(file);
    } 
    if (file && file.name.toLowerCase().endsWith('.json')) {
      handleJsonDrop(files);
    } 
  };

  const selectTraitGroup = (traitGroup) => {
    !isMute && playSound('optionClick');
    setIsPickingColor(false);
    if (selectedTraitGroup?.trait !== traitGroup.trait){
      setTraitView(TraitPage.TRAIT);
      setTraits(characterManager.getTraits(traitGroup.trait)||[]);
      setWardrobeNotice('');

      setSelectedTraitGroup(traitGroup);

      const selectedT = characterManager.getCurrentTraitData(traitGroup.trait)
      const selectedBlendshapeTraits = characterManager.getCurrentBlendShapeTraitData(traitGroup.trait);

      setSelectedTrait(selectedT);
      setSelectedBlendshapeTraits(Object.entries(selectedBlendshapeTraits).reduce((acc,[key,value])=>{acc[key]=value.id;return acc},{}))

      setSelectedVRM(characterManager.getCurrentTraitVRM(traitGroup.trait))
      moveCamera({ targetY: traitGroup.cameraTarget.height, distance: traitGroup.cameraTarget.distance})
    }
    else{
      setTraits(null);
      setSelectedTraitGroup(null)
      setSelectedTrait(null);
      setSelectedBlendshapeTraits({})
      moveCamera({ targetY: 0.8, distance: 3.2 })
    }
  }


  const uploadTrait = () =>{
    if(characterManager.wolfPreparingOutfit||characterManager.wolfSkinBusy)return;
    setIsPickingColor(false);
    var input = document.createElement('input');
    input.type = 'file';
    input.accept=".vrm"
    if(!selectedTraitGroup){
      return console.error("Please select a trait group first")
    }
    input.onchange = e => { 
      var file = e.target.files[0]; 
      if (file && file.name.toLowerCase().endsWith(".vrm")){
        const url = URL.createObjectURL(file);
        setIsLoading(true);
        characterManager.loadCustomTrait(selectedTraitGroup.trait,url).then(()=>{
          setSelectedTrait(characterManager.getCurrentTraitData(selectedTraitGroup.trait));
          setSelectedVRM(characterManager.getCurrentTraitVRM(selectedTraitGroup.trait));
        }).catch(e=>{setWardrobeNotice(e.message);URL.revokeObjectURL(url);}).finally(()=>setIsLoading(false));
      }
    }
    input.click();
  }

  return (
    <div className={styles.container}>
      <div className={`loadingIndicator ${isLoading ? "active" : ""}`}>
        <img className={"rotate"} src="ui/loading.svg" />
      </div>
      <div className={"sectionTitle"}>{t("pageTitles.chooseAppearance")}</div>
      <FileDropComponent 
         onFilesDrop={handleFilesDrop}
      />
      {/* Main Menu section */}
      <div className={styles.wolfWorkspace}>
        <button className={workspace==='shape'?styles.wolfActive:''} onClick={()=>chooseWorkspace('shape')}>Внешность</button>
        <button className={workspace==='wardrobe'?styles.wolfActive:''} onClick={()=>chooseWorkspace('wardrobe')}>Гардероб</button>
        <button className={workspace==='cloth'?styles.wolfActive:''} onClick={()=>chooseWorkspace('cloth')}>Генератор одежды</button>
        <button className={workspace==='tools'?styles.wolfActive:''} onClick={()=>chooseWorkspace('tools')}>Анимации и эмоции</button>
        {workspace!=='tools'&&<label style={{color:'#dce7f1',background:'#202936',padding:'8px',borderRadius:6,fontSize:12,alignSelf:'center'}}><input type="checkbox" disabled={preparing} checked={autoPrepare} onChange={e=>setAutoPrepare(e.target.checked)}/> Авто-подготовка к анимации</label>}
        {workspace==='wardrobe'&&<button disabled={preparing||isLoading} onClick={prepareOutfit}>{preparing?'Подготовка комплекта…':'Подготовить весь комплект'}</button>}
      </div>
      {workspace==='tools'&&<div style={{position:'absolute',top:96,left:32,color:'#dce7f1',background:'#202936',borderRadius:6,padding:'8px 12px',zIndex:1010,fontSize:12,maxWidth:420}}>{['Waist','Chest'].map(g=>{const v=characterManager.getCurrentTraitVRM(g);return v?<div key={g}>{g==='Waist'?'Низ':'Верх'}: {describeWolfPreparation(v,characterManager,g)}</div>:null;})}</div>}
      {workspaceNotice&&<div role="status" style={{position:"absolute",top:108,left:"50%",transform:"translateX(-50%)",background:"#202936",padding:"8px 14px",borderRadius:6,zIndex:1100,maxWidth:650,pointerEvents:"none",color:"#dce7f1"}}>{workspaceNotice}</div>}
      <div className={styles["sideMenu"]} hidden={workspace!=='wardrobe'}>
        <MenuTitle title="Внешность" left={20}/>
        <div className={styles["bottomLine"]} />
        <div className={styles["scrollContainer"]}>
          <div className={styles["editor-container"]}>
            {
              characterManager.getGroupTraits().map((traitGroup, index) => (
                <div key={"options_" + index} 
                className={styles["editorButton"]}
                onClick={() => {
                  selectTraitGroup(traitGroup)
                }}>
                  <TokenBox
                    size={56}
                    icon={ traitGroup.fullIconSvg }
                    rarity={selectedTraitGroup?.trait !== traitGroup.trait ? "none" : "mythic"}
                    
                  />
                  <div className={styles["editorText"]}>{traitGroup.name}</div>
                </div>
              ))
            }
          </div>
        </div>
      </div>

      {/* Option Selection section */
      workspace==='wardrobe' && !!traits && selectedTraitGroup && (
        <div className={styles["selectorContainerPos"]}>
        
          <MenuTitle title={selectedTraitGroup.name} width={130} left={20}/>
          <div
              className={styles["selectorPickerTabs"]}
              >
            {/* color section */
              selectedTrait && selectedTraitGroup.trait !== "Body" && traitView==TraitPage.TRAIT && (
                <div className={styles["selectorColorPickerButton"]}
                  onClick={()=>{setIsPickingColor(!isPickingColor)}}
                  >
                  <img className={styles["selectorColorPickerImg"]} src={colorPicker}/>
                </div>
                 )}
                {selectedTraitGroup && (selectedTraitGroup.getAllDecals()?.length > 0) && <div className={styles["selectorColorPickerButton"]}
                  onClick={()=>traitView==TraitPage.DECAL?setTraitView(TraitPage.TRAIT):setTraitView(TraitPage.DECAL)}
                  >
                  <img className={styles["selectorColorPickerImg"]} src={decalPicker}/>
                </div>}
            </div>
            {
          traitView==TraitPage.TRAIT && !!isPickingColor && (<div 
            draggable = {false}
            className={styles["selectorColorPickerUI"]}>
            <ChromePicker 
              styles={{ default: {picker:{ width: '200px' }} }}
              color={ colorPicked.background }
              onChange={ handleColorChange }
              onChangeComplete={ handleChangeComplete }
              />
          </div>)}
          <div className={styles["bottomLine"]} />
          <div className={styles["scrollContainerOptions"]}>
          {wardrobeNotice&&<p className={styles.wolfWardNotice} role="status">{wardrobeNotice}</p>}
          {traitView===TraitPage.TRAIT&&traits.length===0&&<p className={styles.wolfWardNotice}>Каталог пуст. Можно загрузить совместимый VRM.</p>}
          {traitView===TraitPage.TRAIT&&traits.length>0&&<p className={styles.wolfWardNotice}>Шаблоны: {traits.length}</p>}
          {traitView == TraitPage.TRAIT && (
            <div className={styles["selector-container"]}>
              {traits.length > 0 &&
                <div
                  key={"randomize-trait"}
                  className={`${styles["selectorButton"]}`}
                  onClick={() => {randomTrait(selectedTraitGroup.trait)}}
                >
                  <TokenBox
                    size={56}
                    icon={randomizeIcon}
                    rarity={"none"}
                  />
                </div>
              }
              {/* Null button section */
                !characterManager.isTraitGroupRequired(selectedTraitGroup.trait) ? (
                  <div
                    key={"no-trait"}
                    className={`${styles["selectorButton"]}`}
                    icon={cancel}
                    onClick={() => {removeTrait(selectedTraitGroup.trait)}}
                  >
                    <TokenBox
                      size={56}
                      icon={cancel}
                      rarity={selectedTrait == null ? "mythic" : "none"}
                    />
                  </div>
                ) : (
                  <></>
                )
              }
              {/* All buttons section */
              traits.map((trait, index) => {
                let active = (trait.id === selectedTrait?.id && trait.collectionID === selectedTrait?.collectionID)
                return (
                  <div
                    key={index}
                    className={`${styles["selectorButton"]}`}
                    role="button" tabIndex={0} title={trait.name} aria-label={trait.name}
                    onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectTrait(trait);}}}
                    onClick={()=>selectTrait(trait)}
                  >
                    <TokenBox
                      size={56}
                      iconOverlay={(trait.purchasable && trait.locked) ? SaleIcon:null}
                      icon={trait.fullThumbnail}
                      rarity={active ? "mythic" : "none"}      
                    />
                    <span className={styles.wolfTraitName}>{trait.name}</span>
                  </div>
                )
              })}
            </div>)}
            {traitView == TraitPage.BLEND_SHAPE && (
              <BlendShapeTraitView selectedTrait={selectedTrait} onBack={()=>{setTraitView(TraitPage.TRAIT)}} selectedBlendShapeTrait={selectedBlendshapeTraits} setSelectedBlendshapeTrait={setSelectedBlendshapeTraits} />
            )}
            {traitView == TraitPage.DECAL && (
              <DecalGridView selectedTraitGroup={selectedTraitGroup} onBack={()=>{setTraitView(TraitPage.TRAIT)}} />
            )}
          </div>
          
          <div className={styles["uploadContainer"]}>
            <div 
              className={styles["uploadButton"]}
              onClick={uploadTrait}>
              <div> 
                Загрузить VRM </div>
            </div>
            
          </div>
        </div>
      )}
      <JsonAttributes jsonSelectionArray={jsonSelectionArray}/>
      
      {workspace==='tools' && <RightPanel selectedTrait={selectedTrait} selectedVRM={selectedVRM} traitGroupName={selectedTraitGroup?.trait||""}/>}

      <WolfShapePanel manager={characterManager} moveCamera={moveCamera} visible={workspace==='shape'}/>
      {workspace==='cloth' && <WolfClothPanel manager={characterManager}/>}
      {workspace==='wardrobe' && selectedTraitGroup && <WolfLibraryFitPanel manager={characterManager} group={selectedTraitGroup.trait} selected={selectedTrait}/>}
      {workspace==='cloth' ? null : workspace==='tools' ? <WolfAnimationPanel loadedAnimationName={loadedAnimationName} loadError={animationLoadError} onAnimationFile={handleAnimationDrop} randomize={randomize} busy={isLoading}/> : <div className={styles.wolfPoseBar}><span>Исходная поза · редактирование</span><button onClick={()=>moveCamera({targetY:.85,distance:4.15,azimuth:0})}>Весь персонаж</button><button onClick={()=>moveCamera({targetY:1.62,distance:1.05,azimuth:0})}>Лицо</button></div>}
      <div className={styles.buttonContainer}>
        <CustomButton
          theme="light"
          text={t('callToAction.back')}
          size={14}
          className={styles.buttonLeft}
          onClick={back}
        />

        {
        characterManager.canDownload() &&
          <CustomButton
            theme="light"
            text={t('callToAction.next')}
            size={14}
            className={styles.buttonRight}
            onClick={next}
          />
        }

        
        {/* <CustomButton
          theme="light"
          text={t('callToAction.randomize')}
          size={14}
          className={styles.buttonCenter}
          onClick={randomize}
        />
        <CustomButton
          theme="light"
          text={debugMode ? "normal" : "debug"}
          size={14}
          className={styles.buttonCenter}
          onClick={clickDebugMode}
        /> */}
      </div>
    </div>
  )
}

export default Appearance

/**
 * @param {{selectedTrait:ModelTrait|null,selectedBlendShapeTrait:Record<string,string>,onBack:()=>void,setSelectedBlendshapeTrait:(x:Record<string,string>)=>void}} param0 
 */
const BlendShapeTraitView = ({selectedTrait,onBack,selectedBlendShapeTrait,setSelectedBlendshapeTrait})=>{
  const {characterManager,moveCamera} = React.useContext(SceneContext);

  const groups = characterManager.getBlendShapeGroupTraits(selectedTrait?.traitGroup.trait||"",selectedTrait?.id||"");

  /**
   *
   * @param {string} traitGroup
   * @param {import('../library/CharacterManifestData').BlendShapeGroup} blendShapeGroupTrait 
    */
  const removeBlendShapeTrait = (traitGroup,blendShapeGroupTrait)=>{
    characterManager.removeBlendShapeTrait(traitGroup,blendShapeGroupTrait.trait);
    const blendShapeTraitCopy = {...selectedBlendShapeTrait};
    delete blendShapeTraitCopy[blendShapeGroupTrait.trait]
    setSelectedBlendshapeTrait(blendShapeTraitCopy);
  }
  /**
   * @param {import('../library/CharacterManifestData').BlendShapeTrait} newBlendShape 
   */
  const selectBlendShapeTrait = (newBlendShape)=>{
    const parent = newBlendShape.parentGroup;
    characterManager.loadBlendShapeTrait(selectedTrait?.traitGroup.trait||"",parent.trait||"",newBlendShape?.id||'');
    moveCamera({ targetY: parent.cameraTarget.height, distance: parent.cameraTarget.distance})
    const blendShapeTraitCopy = {...selectedBlendShapeTrait};
    blendShapeTraitCopy[parent.trait||''] = newBlendShape.id;
    setSelectedBlendshapeTrait(blendShapeTraitCopy);
  }

  return (
    <div className={styles["selector-container-column"]}>
        <CustomButton
          theme="dark"
          text={"Back"}
          size={14}
          className={styles.buttonLeft}
          onClick={onBack}
        />
        {groups && groups.length > 0 && groups.map((group)=>{
          return (
            <div key={group.trait} className={styles.blendshapeGroup}> 
              <div>{group.name}</div>
              <div className={styles["selector-container"]} >
                <BlendShapeItem key={"empty"}
                    src={cancel}
                    active={!selectedBlendShapeTrait[group.trait]}
                    blendshapeID="cancel"
                    select={()=>removeBlendShapeTrait(selectedTrait.traitGroup.trait,group)}
                    />
                {group.collection.map((blendShapeTrait)=>{
                  let active = blendShapeTrait.id === selectedBlendShapeTrait[group.trait]
                  return (
                    <BlendShapeItem key={blendShapeTrait.id} src={blendShapeTrait.fullThumbnail||''} active={active} blendshapeID={blendShapeTrait.id} select={()=>selectBlendShapeTrait(blendShapeTrait)}/>
                  )
                })}
              </div>

            </div>
          )
        })}
    </div>
  )
}

/**
 * @param {{active:boolean,blendshapeID:string,src:string,select:()=>void}} param0 
 */
const BlendShapeItem = ({active,blendshapeID,src,select})=>{

  return (
    <div
      key={blendshapeID}
      className={`${styles["selectorButton"]}`}
      onClick={select}
    >
      <TokenBox
        size={56}
        icon={src||''}
        rarity={active ? "mythic" : "none"}      
      />
    </div>
  )
}