/**
 * Camera layers of the simulations' own renderer (lib/pipeline.js). They stand apart from it so that a page that brings
 * its own renderer can use the Cinema view without loading three.js a second time.
 */
/** orbit lines, axes and other drawn helpers: part of the scene, so planets hide them */
export const GUIDE_LAYER = 2;
/** text and markers, drawn after the tone curve: exact colours, sharp whatever the scene's resolution is */
export const LABEL_LAYER = 3;
