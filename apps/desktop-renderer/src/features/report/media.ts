/**
 * The mesh viewer loads models through media:load-model, which accepts only
 * OBJ and ASCII STL. glTF/GLB exports are recorded as "model" media too, so
 * callers check this before offering or auto-loading a model in the viewer.
 */
export const canOpenInMeshViewer = (filePath: string): boolean => /\.(obj|stl)$/i.test(filePath);
