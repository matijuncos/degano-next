import type { EquipmentChangeNotice } from '@/utils/dateChangeConflicts';
import type { EventVideo } from '@/utils/eventVideos';
import { NewEquipment } from '@/components/equipmentStockTable/types';
import { ReactNode } from 'react';

export interface ExtraContact {
  _id: string;
  name: string;
  phone: string;
  rol: string;
  type: 'contact';
}

// Equipamiento "negativo" / a tercerizar (excede el stock real). Solo datos de
// display: nombre + categoría + cantidad. No representa unidades del inventario.
export interface ExtraEquipmentItem {
  name: string;
  categoryId?: string;
  mainCategoryName?: string;
  quantity: number;
}

export interface BudgetAnnex {
  id: string;
  description: string;
  amount: string;
}

export interface BudgetFile {
  id: string;
  url: string;
  fileName: string;
  uploadedAt: string;
}

export interface ExtraClient {
  _id?: string;
  fullName: string;
  phoneNumber: string;
  email?: string;
  rol: string;
  age?: string;
  address?: string;
}

export interface CeremonyMusic {
  ingreso: string;
  firmas: string;
  salida: string;
  otros?: { titulo: string; cancion: string }[];
}

// Ceremonia civil: el ingreso se desglosa (ver utils/civilCeremony.ts).
// `ingreso` queda solo por eventos viejos.
export interface CivilCeremonyMusic extends CeremonyMusic {
  ingresoNovios?: string;
  ingresoNovio?: string;
  ingresoNovia?: string;
}

export interface AmbienceMusicItem {
  descripcion: string; // ej: "Recepción", "Cena"
  generos: string[]; // ej: ["Chill out", "electro pop", "Sunset"]
}

export interface EventModel {
  // All event properties
  // Cliente principal elegido de la lista (`clients._id`); los eventos viejos no lo tienen
  clientId?: string;
  fullName: string;
  phoneNumber: string;
  rol: string;
  extraClients: ExtraClient[];
  email?: string;
  age: string;
  address: string;
  type: string;
  // Categoría de la lista (event_categories); `type` es una copia de su nombre
  categoryId?: string;
  company?: string;
  guests: string;
  eventAddress: string;
  eventCity: string;
  eventProvince?: string;
  lugar: string;
  venueContact?: string; // Legacy - mantener para retrocompatibilidad
  venueContactName?: string; // Nuevo campo - nombre del contacto
  venueContactPhone?: string; // Nuevo campo - teléfono del contacto
  venueMapsUrl?: string; // Link de Google Maps del lugar (se autocompleta desde el salón)
  churchDate?: string;
  civil: string;
  bands: Array<Band>;
  music: Music;
  equipment: NewEquipment[];
  // Equipamiento "negativo" / a tercerizar: cantidades por nombre que exceden el
  // stock real disponible (se muestran en rojo). NO son unidades del inventario:
  // no tienen _id ni scheduledUses y NO afectan la disponibilidad real.
  extraEquipment?: ExtraEquipmentItem[];
  // Avisos de equipos cambiados al resolver un choque de fechas de OTRO evento (solo los escribe el servidor)
  equipmentChangeNotices?: EquipmentChangeNotice[];
  equipmentPrice: number;
  payment: {
    upfrontAmount: string;
    upfrontDescription?: string; // Info extra / concepto del adelanto
    totalPaymentDate?: Date;
    totalToPay: string;
    partialPaymentDate: Date;
    partialPayed: boolean;
    totalPayed: boolean;
    subsequentPayments?: any[];
    annexes?: BudgetAnnex[];
    budgetFileUrl?: string;
    budgetFiles?: BudgetFile[];
  };
  moreData: string;
  date: Date | string;
  endDate: Date | string;
  active: boolean;
  playlist: {
    label: string;
    url: string;
  }[];
  // status: string;
  _id: string;
  welcomeSongs?: string[]; // Tema 1, Tema 2, etc.
  walkIn?: string[]; // Canción de rosas - Tema 1, Tema 2, etc.
  vals?: string[]; // Vals 1, Vals 2, etc.
  openingPartySong?: string; // LEGACY: Migrar a openingPartySongs
  openingPartySongs?: string[]; // Apertura de pista - Tema 1, Tema 2, etc.
  closingSongs?: string[]; // Canciones para cierre de evento - Tema 1, Tema 2, etc.
  customMoments?: { titulo: string; cancion: string }[]; // Momentos personalizados del usuario
  ceremoniaCivil?: CivilCeremonyMusic;
  ceremoniaExtra?: CeremonyMusic;
  ambienceMusic?: AmbienceMusicItem[];
  timing?: {
    time: string;
    title: string;
    details: string;
  }[];
  staff?: {
    employeeId: string;
    employeeName: string;
    rol: string;
    roleIds?: string[]; // roles del catálogo (definen el monto en Cobros)
  }[];
  staffArrivalDate?: string | Date;
  staffArrivalTime?: string;
  equipmentArrivalDate?: string | Date;
  equipmentArrivalTime?: string;
  // Llegada del equipamiento > 3 días antes confirmada para estas fechas (utils/reservationRange)
  equipmentArrivalConfirmedFor?: string;
  equipmentCategoryOrder?: string[];
  // Orden de los equipos (por nombre) DENTRO de cada categoría.
  // Mapa: nombre de categoría → lista ordenada de nombres de equipo.
  equipmentItemOrder?: { [categoryName: string]: string[] };
  // Archivos de la sección Música (misma forma que `files`, subcarpeta 'musica')
  musicFiles?: { url: string; name: string; mimeType: string; uploadedAt: string }[];
  files?: {
    url: string;
    name: string;
    mimeType: string;
    uploadedAt: string;
  }[];
  // Identificador único para la "carpeta" (prefijo) de archivos en S3.
  // Independiente del _id: se genera al crear el evento y nunca cambia.
  folderId?: string;
  // Videos del evento (Drive). NO se guardan en el evento: /api/getEvent los
  // agrega al leer desde la colección event_videos (todos los estados).
  videos?: EventVideo[];
  // Número de remito asignado (formato "0001 - 00000097"). Se genera una vez
  // por evento vía /api/remitoNumber y se reutiliza en cada impresión.
  remitoNumber?: string;
  // Tipo: evento (sin campo = evento) o alquiler. Ver utils/eventKind.ts
  eventKind?: 'evento' | 'alquiler';
}
export interface SelectedEventType extends EventModel {
  title?: string;
  start?: string;
  end?: string;
  allDay: boolean;
  selectable: boolean;
  _id: string;
}

export interface DeganoContextProps {
  selectedEvent: SelectedEventType | null;
  setSelectedEvent: Function;
  activeNavTab: number;
  setActiveNavTab: Function;
  singleEventData: EventModel | null;
  setSingleEventData: Function;
  allEvents: EventModel[];
  setAllEvents: Function;
  formState: number;
  setFormState: Function;
  validate: boolean;
  setValidate: Function;
  fetchEvents: () => void;
  loading: boolean;
  setLoading: Function;
  folderName: string;
  setFolderName: Function;
  authToken: string;
  setAuthToken: Function;
  updateEventInList: (event: EventModel) => void;
  addEventToList: (event: EventModel) => void;
}
export interface DataverseProviderProps {
  children: ReactNode;
}

export interface Equipment {
  name: string;
  quantity: number;
  price: number;
}

export interface Music {
  genres: {
    genre: string;
    value: number;
  }[];
  forbidden: string[];
  required: string[];
}

export interface Band {
  _id: string;
  bandName: string;
  showTime?: string;
  testTime?: string;
  bandInfo: string;
  contacts: ExtraContact[];
  fileUrls?: string[]; // Array para múltiples archivos
  type: 'band';
}

export interface EmployeeModel {
  _id?: string;
  fullName: string;
  cardId: string;
  rol: string;
  license: string;
  licenseType?: string;
  email?: string; // email con el que inicia sesión (vincula al empleado con su login)
  // Directorio único: los registros creados desde STAFF son personal de eventos
  // (isStaff true o ausente = legacy). Los que se auto-crean en el primer login
  // de alguien sin registro quedan en false: existen solo para poder sumarlos
  // como miembros de tableros/calendarios, y NO aparecen en ningún selector.
  isStaff?: boolean;
  // Se estampan en el login (ver /api/me). Sirven para saber si el email cargado
  // corresponde a una cuenta real y si esa persona ya entró alguna vez.
  authSub?: string;
  lastLoginAt?: string | Date;
}

export type EventsList = EventModel[];
