<?php

namespace OpenDominion\Http\Requests\MessageBoard;

use OpenDominion\Http\Requests\AbstractRequest;

class CreateThreadRequest extends AbstractRequest
{
    /**
     * {@inheritdoc}
     */
    public function rules()
    {
        return [
            'category' => 'required|integer|exists:message_board_categories,id',
            'title' => 'required|string|max:80',
            'body' => 'required|string|max:20000',
            'homepage_display' => 'sometimes|boolean',
            'homepage_preset' => 'nullable|in:announcement,round,patch,event',
            'homepage_subtitle' => 'nullable|string|max:255',
            'homepage_url' => 'nullable|url|max:255',
        ];
    }
}
