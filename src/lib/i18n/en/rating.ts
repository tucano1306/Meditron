// Rating del pasajero: calificar al cerrar, lo que dicen los choferes de Larry's y tu nombre
// Español tal como sale en la app → inglés. Con huecos: {0}, {1}… en el orden del español.
// Los niveles (Muy bueno … Malo) llevan su inglés en la etiqueta: «Regular» es también la gasolina.

export const exact: Record<string, string> = {
  "¿Cómo fue el pasajero?": "How was the passenger?",
  "Cuando calificas a un pasajero al cerrar un trabajo, los otros choferes de Larry's ven tu rating con este nombre. No hay que escribirlo cada vez: va solo en todos tus ratings, también en los de antes.": "When you rate a passenger after closing a job, Larry's other drivers see your rating with this name. No need to type it each time: it goes on all your ratings, earlier ones too.",
  "Ej.: Pedro": "E.g.: Pedro",
  "Elige Muy bueno, Bueno, Regular o Malo": "Choose Very good, Good, Fair or Bad",
  "Error al cargar el rating del pasajero": "Error loading the passenger rating",
  "Error al cargar tu nombre": "Error loading your name",
  "Error al guardar el rating": "Error saving the rating",
  "Error al guardar tu nombre": "Error saving your name",
  "Error al quitar el rating": "Error removing the rating",
  "Escribe tu nombre": "Enter your name",
  "Escribe tu nombre (hasta 40 letras)": "Enter your name (up to 40 letters)",
  "Escribe tu nombre para los ratings": "Enter your name for ratings",
  "Guardado. Solo lo ves tú: este trabajo no es de Larry's.": "Saved. Only you can see it: this isn't a Larry's job.",
  "Lo que dicen los choferes de Larry's:": "What Larry's drivers say:",
  "Lo ven los choferes de Larry's.": "Larry's drivers can see it.",
  "Lo ven los otros choferes de Larry's": "Larry's other drivers see it",
  "Ningún chofer de Larry's lo ha calificado todavía.": "No Larry's driver has rated this passenger yet.",
  "No se pudo guardar el rating": "Couldn't save the rating",
  "No se pudo guardar tu nombre": "Couldn't save your name",
  "No se pudo quitar el rating": "Couldn't remove the rating",
  "Para calificar al pasajero, el trabajo necesita su nombre y apellido": "To rate the passenger, the job needs their first and last name",
  "Para calificarlo, escribe abajo su nombre y apellido.": "To rate them, enter their first and last name below.",
  "Primero cierra el trabajo": "Close the job first",
  "Primero termina el turno": "End the shift first",
  "Quitando…": "Removing…",
  "Quitar mi rating": "Remove my rating",
  "Rating del pasajero": "Passenger rating",
  "Se pide la primera vez que calificas a un pasajero": "Asked the first time you rate a passenger",
  "Se pide una sola vez: tus ratings de ahora en adelante llevan este nombre. Lo cambias en Ajustes.": "Asked only once: from now on your ratings carry this name. You can change it in Settings.",
  "Solo lo ves tú: este trabajo no es de Larry's.": "Only you can see it: this isn't a Larry's job.",
  "Solo se comparte el nivel que das (Muy bueno, Bueno, Regular o Malo), este nombre y la fecha. Los ratings de trabajos de otras compañías solo los ves tú.": "Only the level you give (Very good, Good, Fair or Bad), this name and the date are shared. Ratings of jobs from other companies are only visible to you.",
  "Tu nombre en los ratings": "Your name on ratings",
  "Tu nombre para los otros choferes": "Your name for the other drivers",
  "Tus ratings de antes en esta compañía:": "Your earlier ratings at this company:",
  "Un chofer": "A driver",
}

export const patterns: Record<string, string> = {
  "Guardado. Lo ven los choferes de Larry's como «{0}».": "Saved. Larry's drivers see it as «{0}».",
  "Los choferes de Larry's te ven como «{0}»": "Larry's drivers see you as «{0}»",
  "Tus ratings salen como «{0}»": "Your ratings show as «{0}»",
}
