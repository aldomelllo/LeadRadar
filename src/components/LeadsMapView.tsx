import React, { useMemo, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
} from '@vis.gl/react-google-maps';
import { ExternalLink, MapPin, Phone } from 'lucide-react';
import type { Lead } from '../types/lead';

interface LeadsMapViewProps {
  leads: Lead[];
  mapsApiKey: string;
  onSelectLead: (lead: Lead) => void;
}

const LeadMarkerItem: React.FC<{
  lead: Lead;
  isSelected: boolean;
  onOpenInfo: (leadId: string) => void;
  onCloseInfo: () => void;
  onSelectLead: (lead: Lead) => void;
}> = ({ lead, isSelected, onOpenInfo, onCloseInfo, onSelectLead }) => {
  const [markerRef, marker] = useAdvancedMarkerRef();

  if (!lead.location) return null;

  const pinBg =
    lead.websiteStatus === 'sem_site'
      ? '#DC2626'
      : lead.stage === 'novo'
        ? '#1D4ED8'
        : '#15803D';

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: lead.location.lat, lng: lead.location.lng }}
        title={lead.name}
        onClick={() => onOpenInfo(lead.id)}
      >
        <Pin background={pinBg} borderColor="#FFFFFF" glyphColor="#FFFFFF" />
      </AdvancedMarker>

      {isSelected && marker && (
        <InfoWindow anchor={marker} maxWidth={280} onCloseClick={onCloseInfo}>
          <div className="space-y-2 p-1 text-slate-900">
            <div>
              <p className="text-sm font-semibold leading-snug text-slate-900">{lead.name}</p>
              <p className="text-xs text-slate-500">
                {lead.segment} · {lead.city}
              </p>
            </div>
            <p className="text-xs text-slate-600">{lead.address}</p>
            {lead.phone && (
              <p className="flex items-center gap-1.5 font-mono text-xs text-slate-800">
                <Phone className="h-3.5 w-3.5 text-slate-500" />
                {lead.phone}
              </p>
            )}
            <p className="text-xs font-medium text-blue-700">
              Precisa: {lead.recommendedServices.slice(0, 2).join(', ')}
            </p>
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => onSelectLead(lead)}
                className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                Abrir CRM
              </button>
              <a
                href={lead.googleMapsUri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                GMN
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

export const LeadsMapView: React.FC<LeadsMapViewProps> = ({ leads, mapsApiKey, onSelectLead }) => {
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);

  const mappableLeads = useMemo(
    () => leads.filter((l) => l.location && Number.isFinite(l.location.lat) && Number.isFinite(l.location.lng)),
    [leads],
  );

  const center = useMemo(() => {
    if (mappableLeads.length === 0) {
      return { lat: -23.5639, lng: -46.6542 };
    }
    const sum = mappableLeads.reduce(
      (acc, l) => ({
        lat: acc.lat + (l.location?.lat ?? 0),
        lng: acc.lng + (l.location?.lng ?? 0),
      }),
      { lat: 0, lng: 0 },
    );
    return {
      lat: sum.lat / mappableLeads.length,
      lng: sum.lng / mappableLeads.length,
    };
  }, [mappableLeads]);

  if (!mapsApiKey) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <MapPin className="mx-auto h-8 w-8 text-slate-400" />
        <h3 className="mt-3 text-base font-semibold text-slate-900">Mapa Interativo Indisponível sem Chave Pública</h3>
        <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
          Você ainda pode abrir cada empresa diretamente no Google Meu Negócio pelos links individuais ou utilizar a
          visão de tabela e funil normalmente.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 text-xs text-slate-600">
        <span className="font-medium text-slate-800">
          Visualização Geográfica ({mappableLeads.length} empresa(s) mapeada(s))
        </span>
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-red-700">Vermelho: Sem site próprio</span>
          <span aria-hidden="true">·</span>
          <span className="text-blue-700">Azul: Novo lead</span>
          <span aria-hidden="true">·</span>
          <span className="text-emerald-700">Verde: Em contato / Funil</span>
        </div>
      </div>

      <div className="h-[540px] w-full">
        <APIProvider apiKey={mapsApiKey} language="pt-BR" region="BR" libraries={['marker']}>
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultCenter={center}
            defaultZoom={12}
            gestureHandling="greedy"
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            style={{ width: '100%', height: '100%' }}
          >
            {mappableLeads.map((lead) => (
              <LeadMarkerItem
                key={lead.id}
                lead={lead}
                isSelected={selectedMarkerId === lead.id}
                onOpenInfo={(id) => setSelectedMarkerId(id)}
                onCloseInfo={() => setSelectedMarkerId(null)}
                onSelectLead={onSelectLead}
              />
            ))}
          </GoogleMap>
        </APIProvider>
      </div>
    </div>
  );
};
