import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

const wsPath=path.join(__dirname,"ComparisonWorkspace.tsx");
const wsSrc=fs.readFileSync(wsPath,"utf8");
const mainPath=path.join(__dirname,"../../../electron/main.cjs");
const mainSrc=fs.readFileSync(mainPath,"utf8");
const preloadPath=path.join(__dirname,"../../../electron/preload.cjs");
const preloadSrc=fs.readFileSync(preloadPath,"utf8");

describe("ComparisonWorkspace preview parity with CatalogViewer",()=>{
  it("uses WIC preview for HEIC/JPG via getWicPreview (reuses wicImageProvider)",()=>{
    expect(wsSrc).toContain("getWicPreview");
    // wicImageProvider is in main, not directly in workspace, but workspace uses getWicPreview via api
    expect(mainSrc).toContain("wicImageProvider.getJpegThumbnail");
    // 14.10-R1: extension list (incl .heic/.heif) lives in the shared resolver module
    const resolverSrc=fs.readFileSync(path.join(__dirname,"comparisonPreviewResolver.ts"),"utf8");
    expect(resolverSrc).toContain("'heic'");
    expect(resolverSrc).toContain("'heif'");
    expect(wsSrc).toContain("isPreviewableImage");
  });
  it("has Open button that opens original via shell.openPath",()=>{
    expect(wsSrc).toContain("Open");
    expect(wsSrc).toContain("openPath");
    // Should not open thumbnail
    expect(wsSrc).not.toContain("thumbs");
  });
  it("main has files:wicPreview IPC reusing wicImageProvider",()=>{
    expect(mainSrc).toContain("files:wicPreview");
    expect(mainSrc).toContain("wicImageProvider.getJpegThumbnail");
  });
  it("preload exposes getWicPreview",()=>{
    expect(preloadSrc).toContain("getWicPreview");
    expect(preloadSrc).toContain("files:wicPreview");
  });
  it("thumbs exclusion is structural (thumbs segment)",()=>{
    const dupPath=path.join(__dirname,"../../../electron/duplicateEngine.cjs");
    const dupSrc=fs.readFileSync(dupPath,"utf8");
    expect(dupSrc).toContain("isThumbsPath");
    expect(dupSrc).toContain("thumbs");
  });
});
