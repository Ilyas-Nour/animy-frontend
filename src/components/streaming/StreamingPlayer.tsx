'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import Hls from 'hls.js'
import { Loader2, AlertCircle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface StreamingPlayerProps {
    episodeId: string
    episodeNumber?: number | string
    poster?: string
    provider?: string
    malId?: number
    title?: string
    tmdbId?: string
    subDub?: 'sub' | 'dub'
}

type ServerType = 'hianime' | 'vidlink'

export function StreamingPlayer({ episodeId, episodeNumber, poster, provider, malId, title, tmdbId, subDub = 'sub' }: StreamingPlayerProps) {
    const [sources, setSources] = useState<any>(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [retryCount, setRetryCount] = useState(0)
    const [activeServer, setActiveServer] = useState<any>(null)
    const [availableServers, setAvailableServers] = useState<any[]>([])
    const [selectedQuality, setSelectedQuality] = useState<string | null>(null)
    const failedServersRef = useRef<Set<string>>(new Set())
    const videoRef = useRef<HTMLVideoElement>(null)
    const hlsRef = useRef<Hls | null>(null)

    const fetchSources = useCallback(async () => {
        try {
            setLoading(true)
            setError(null)

            let queryParams = `?provider=hianime`
            if (malId) queryParams += `&malId=${malId}`
            if (episodeNumber) queryParams += `&ep=${episodeNumber}`
            if (title) queryParams += `&title=${encodeURIComponent(title)}`
            if (tmdbId) queryParams += `&tmdbId=${encodeURIComponent(tmdbId)}`
            if (subDub) queryParams += `&subDub=${encodeURIComponent(subDub)}`

            const res = await fetch(`/api/streaming/watch/${encodeURIComponent(episodeId)}${queryParams}`)

            if (!res.ok) {
                setError('Failed to fetch streaming signals')
                return
            }

            const data = await res.json()
            const resData = data.data || data
            const serverList = (Array.isArray(resData.servers) && resData.servers.length > 0)
                ? resData.servers
                : (Array.isArray(resData.sources) && resData.sources.length > 0)
                    ? resData.sources
                    : (Array.isArray(data.servers) ? data.servers : [])

            setSources(resData)

            if (serverList.length > 0) {
                setAvailableServers(serverList)
                // Set first native server as default if available, otherwise first server
                const defaultServer = serverList.find((s: any) => s.isNative) || serverList[0]
                setActiveServer(defaultServer)
            } else {
                setError('No compatible server found')
            }
        } catch (err: any) {
            console.error('Error fetching sources:', err)
            setError('Synchronization lost. Signal failed.')
        } finally {
            setLoading(false)
        }
    }, [episodeId, episodeNumber, malId, title, tmdbId, subDub])

    const handleServerFailover = useCallback(() => {
        if (!activeServer || availableServers.length <= 1) {
            setError('All streaming nodes offline.')
            return
        }
        failedServersRef.current.add(activeServer.name)
        const nextServer = availableServers.find(s => !failedServersRef.current.has(s.name))

        if (!nextServer) {
            setError('All streaming nodes offline.')
            return
        }

        setActiveServer(nextServer)
        setSelectedQuality(null)
        setRetryCount(0)
        setError(null)
    }, [activeServer, availableServers])

    const initializePlayer = useCallback(() => {
        if (!activeServer || !activeServer.isNative || !videoRef.current) return

        const videoSource =
            (selectedQuality && activeServer.sources?.find((s: any) => s.quality === selectedQuality)) ||
            activeServer.sources?.find((s: any) => s.quality === '1080p') ||
            activeServer.sources?.find((s: any) => s.quality === '720p') ||
            activeServer.sources?.find((s: any) => s.quality === 'default') ||
            activeServer.sources?.[0]

        let videoUrl = videoSource ? videoSource.url : activeServer.url
        if (!videoUrl) return

        setError(null)

        if (Hls.isSupported() && (videoUrl.includes('.m3u8') || videoSource?.isM3U8)) {
            if (hlsRef.current) hlsRef.current.destroy()

            const hls = new Hls({
                capLevelToPlayerSize: true,
                autoStartLoad: true,
                enableWorker: true,
                maxBufferLength: 120, // Buffer 2 minutes ahead
                maxMaxBufferLength: 600, // Allow up to 10 minutes if memory allows
                maxBufferSize: 60 * 1000 * 1000, // Allow 60MB RAM usage for buffering
            })

            hls.loadSource(videoUrl)
            hls.attachMedia(videoRef.current)

            hls.on(Hls.Events.MANIFEST_PARSED, () => {
                videoRef.current?.play().catch(console.error)
            })

            hls.on(Hls.Events.ERROR, (event, data) => {
                if (data.fatal) {
                    if (retryCount < 2) {
                        setRetryCount(prev => prev + 1)
                        hls.destroy()
                        setTimeout(() => initializePlayer(), 1000)
                    } else {
                        hls.destroy()
                        handleServerFailover()
                    }
                }
            })

            hlsRef.current = hls
        } else if (videoRef.current?.canPlayType('application/vnd.apple.mpegurl')) {
            videoRef.current.src = videoUrl
            videoRef.current.addEventListener('loadedmetadata', () => {
                videoRef.current?.play().catch(console.error)
            })
            videoRef.current.addEventListener('error', () => {
                handleServerFailover()
            })
        }
    }, [activeServer, retryCount, handleServerFailover])

    useEffect(() => {
        // Reset state when episode or audio track (sub/dub) changes
        failedServersRef.current.clear()
        setSelectedQuality(null)
        setSources(null)
        setAvailableServers([])
        setActiveServer(null)
    }, [episodeId, subDub])

    useEffect(() => {
        if (!sources) {
            fetchSources()
        }
    }, [episodeId, subDub, sources, fetchSources])

    useEffect(() => {
        if (!activeServer || !activeServer.isNative || !videoRef.current) return

        initializePlayer()

        return () => {
            if (hlsRef.current) {
                hlsRef.current.destroy()
            }
        }
    }, [activeServer, initializePlayer])

    const renderPlayer = () => {
        if (loading) {
            return (
                <div className="aspect-video bg-black/50 rounded-xl flex items-center justify-center border border-white/5">
                    <div className="flex flex-col items-center gap-3">
                        <Loader2 className="w-10 h-10 animate-spin text-indigo-500" />
                        <p className="text-white/60 text-[10px] font-black uppercase tracking-widest">Scanning frequencies...</p>
                    </div>
                </div>
            )
        }

        if (error || !activeServer) {
            return (
                <div className="aspect-video bg-black/50 rounded-xl flex items-center justify-center border border-white/5">
                    <div className="flex flex-col items-center gap-4 text-center px-4">
                        <AlertCircle className="w-12 h-12 text-rose-500/50" />
                        <p className="text-white/40 text-xs font-bold uppercase tracking-tight">{error || 'No compatible server found'}</p>
                        <Button onClick={fetchSources} variant="outline" className="gap-2 border-white/10 hover:bg-white/5">
                            <RefreshCw className="w-4 h-4" /> Re-sync
                        </Button>
                    </div>
                </div>
            )
        }

        // Handle Iframe Servers (VidLink, Vidsrc, etc)
        if (!activeServer.isNative) {
            const iframeUrl = activeServer.url
            
            if (!iframeUrl) return null

            return (
                <div className="aspect-video bg-black rounded-xl overflow-hidden border border-white/10 relative shadow-2xl">
                    <iframe
                        src={iframeUrl}
                        className="w-full h-full"
                        allowFullScreen
                        allow="autoplay; encrypted-media"
                        referrerPolicy="no-referrer"
                    />
                </div>
            )
        }

        // Handle Native HLS (HiAnime / AnimePahe / Witanime)
        return (
            <div className="aspect-video bg-black rounded-xl overflow-hidden relative border border-white/10 shadow-2xl">
                <video
                    ref={videoRef}
                    className="w-full h-full"
                    controls
                    crossOrigin="anonymous"
                    poster={poster}
                    playsInline
                >
                    {Array.isArray(activeServer.subtitles) && activeServer.subtitles.map((sub: any, i: number) => (
                        <track
                            key={`${sub.lang || 'sub'}-${i}`}
                            kind="subtitles"
                            src={sub.url}
                            srcLang={sub.lang?.slice(0, 2)?.toLowerCase() || 'en'}
                            label={sub.lang || 'English'}
                            default={i === 0}
                        />
                    ))}
                </video>
            </div>
        )
    }

    return (
        <div className="space-y-6">
            {/* Server Selection */}
            <div className="flex flex-col gap-3">
                <div className="flex items-center gap-3">
                    <span className="text-[10px] font-black text-white/40 uppercase tracking-[0.2em]">Transmission Nodes</span>
                    <div className="flex-1 h-px bg-white/5" />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {availableServers.map((server, idx) => (
                        <Button
                            key={`${server.provider}-${idx}`}
                            size="sm"
                            variant={activeServer?.name === server.name ? 'default' : 'outline'}
                            onClick={() => {
                                setSelectedQuality(null)
                                setActiveServer(server)
                            }}
                            className={cn(
                                "text-[10px] h-9 px-4 font-black uppercase tracking-widest transition-all rounded-xl border",
                                activeServer?.name === server.name 
                                    ? "bg-indigo-600 text-white border-indigo-500 shadow-lg shadow-indigo-500/20 scale-[1.02]" 
                                    : "bg-white/5 border-white/5 text-white/60 hover:bg-white/10 hover:text-white"
                            )}
                        >
                            {server.name}
                        </Button>
                    ))}
                </div>
                {activeServer?.isNative && Array.isArray(activeServer.sources) && activeServer.sources.length > 1 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span className="text-[10px] font-black text-white/40 uppercase tracking-[0.2em]">Quality</span>
                        {activeServer.sources.map((src: any, i: number) => (
                            <button
                                key={`${src.quality || 'auto'}-${i}`}
                                type="button"
                                onClick={() => setSelectedQuality(src.quality)}
                                className={cn(
                                    "text-[10px] px-2.5 py-1 rounded-lg font-bold uppercase border transition-all",
                                    (selectedQuality || activeServer.sources[0]?.quality) === src.quality
                                        ? "bg-indigo-500/20 border-indigo-500/50 text-indigo-300"
                                        : "bg-white/5 border-white/5 text-white/50 hover:text-white"
                                )}
                            >
                                {src.quality || 'Auto'}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* Video Container */}
            <div className="relative group">
                {renderPlayer()}
                
                {/* Server Badge Overlay */}
                {activeServer && (
                    <div className="absolute top-4 right-4 z-10 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                        <div className="px-4 py-1.5 bg-black/80 backdrop-blur-xl rounded-full text-[9px] uppercase font-black tracking-[0.2em] text-indigo-400 border border-indigo-500/30 shadow-2xl">
                            {activeServer.isNative ? 'Direct Node' : 'Satellite Link'}
                        </div>
                    </div>
                )}
            </div>
        </div>
    )
}
