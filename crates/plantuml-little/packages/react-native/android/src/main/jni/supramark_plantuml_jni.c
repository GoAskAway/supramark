/* Pass standard UTF-8 bytes in both directions. JNI string functions
 * use modified UTF-8, which is incompatible with Rust str. */
#include <jni.h>
#include <stdint.h>

#include "supramark_plantuml.h"

JNIEXPORT jbyteArray JNICALL
Java_com_supramark_plantumlnative_SupramarkPlantumlModule_nativeRenderUtf8(
    JNIEnv *env, jclass cls, jbyteArray source, jintArray statusOut, jboolean restricted)
{
    (void)cls;
    if (statusOut == NULL || (*env)->GetArrayLength(env, statusOut) < 1) return NULL;
    if (source == NULL) {
        jint status = SUPRAMARK_PLANTUML_ERR_NULL_INPUT;
        (*env)->SetIntArrayRegion(env, statusOut, 0, 1, &status);
        return NULL;
    }

    jsize len = (*env)->GetArrayLength(env, source);
    jbyte *bytes = (*env)->GetByteArrayElements(env, source, NULL);
    if (bytes == NULL) return NULL; // JVM exception pending

    uint8_t *out = NULL;
    size_t outLen = 0;
    jint status = restricted
        ? supramark_plantuml_render_restricted((const char *)bytes, (size_t)len, &out, &outLen)
        : supramark_plantuml_render((const char *)bytes, (size_t)len, &out, &outLen);
    (*env)->ReleaseByteArrayElements(env, source, bytes, JNI_ABORT);

    if (outLen > INT32_MAX) status = SUPRAMARK_PLANTUML_ERR_RENDER;
    (*env)->SetIntArrayRegion(env, statusOut, 0, 1, &status);
    jbyteArray result = NULL;
    if (status == SUPRAMARK_PLANTUML_OK) {
        result = (*env)->NewByteArray(env, (jsize)outLen);
        if (result != NULL) {
            (*env)->SetByteArrayRegion(env, result, 0, (jsize)outLen, (const jbyte *)out);
        }
    }
    supramark_plantuml_free(out, outLen);
    return result;
}

JNIEXPORT jstring JNICALL
Java_com_supramark_plantumlnative_SupramarkPlantumlModule_nativeGetVersion(
    JNIEnv *env, jclass cls)
{
    (void)cls;
    const char *v = supramark_plantuml_version();
    if (v == NULL) return NULL;
    return (*env)->NewStringUTF(env, v);
}
