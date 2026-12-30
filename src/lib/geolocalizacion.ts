// Ubicación actual del dispositivo (solo navegador). La usan el seguimiento en vivo y el cálculo de distancia.

export function mensajeErrorGeo(error: GeolocationPositionError) {
  if (error.code === error.PERMISSION_DENIED) {
    return "No se dio permiso para usar la ubicación. Habilitalo en la configuración del navegador (en iPhone: Ajustes → Privacidad → Localización → Safari) y volvé a intentar.";
  }
  if (error.code === error.TIMEOUT) return "Tardó demasiado en obtener la ubicación. Probá de nuevo.";
  return "No se pudo obtener la ubicación del celular. Revisá que el GPS esté activado.";
}

export function obtenerPosicion() {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 20000,
      maximumAge: 0,
    });
  });
}
